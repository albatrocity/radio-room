// Spike S5: clip players inside the engine. JSON commands on stdin, JSON replies on stdout.
// Clips are decoded to memory by a helper process and mixed by the output device's callback.
// The device itself is fed silence; the mix is kept in memory so its first samples can be checked.
//   clips --out <device> --decoder <mpv>
import CoreAudio
import Foundation
import Synchronization

func arg(_ n: String) -> String { let a = CommandLine.arguments; return a[a.firstIndex(of: n)! + 1] }
let RATE = 48000
let outLock = NSLock()
func reply(_ d: [String: Any]) {
    let j = try! JSONSerialization.data(withJSONObject: d)
    outLock.withLock { FileHandle.standardOutput.write(j + Data([10])) }
}

final class Clip: @unchecked Sendable {
    static let maxFrames = 6 * 60 * RATE            // themes are capped at 5 minutes by the server
    let pcm = UnsafeMutablePointer<Float>(OpaquePointer(mmap(nil, Clip.maxFrames * 8, PROT_READ | PROT_WRITE, MAP_ANON | MAP_PRIVATE, -1, 0)!))
    let decoded = Atomic<Int>(0), complete = Atomic<Bool>(false), pos = Atomic<Int>(0), seekTo = Atomic<Int>(-1)
    let source: String, asked = Date(); var failed = false, firstAudioMs: Double?
    let proc = Process()
    init(_ s: String) { source = s }
    deinit { munmap(pcm, Clip.maxFrames * 8) }
    func decode(_ done: @escaping @Sendable () -> Void) {
        let pipe = Pipe()
        proc.executableURL = URL(fileURLWithPath: arg("--decoder"))
        proc.arguments = ["--no-config", "--no-video", "--no-terminal", "--ao=pcm", "--ao-pcm-waveheader=no", "--ao-pcm-file=/dev/stdout",
                          "--audio-format=float", "--audio-samplerate=\(RATE)", "--audio-channels=stereo", "--", source]
        proc.standardOutput = pipe; proc.standardError = FileHandle.nullDevice; proc.standardInput = FileHandle.nullDevice
        Thread.detachNewThread { [self] in
            do { try proc.run() } catch { failed = true }
            var bytes = 0; let raw = UnsafeMutableRawPointer(pcm), fd = pipe.fileHandleForReading.fileDescriptor
            if !failed { try? pipe.fileHandleForWriting.close() }
            while !failed, bytes < Clip.maxFrames * 8 {
                let n = read(fd, raw + bytes, min(65536, Clip.maxFrames * 8 - bytes))
                if n <= 0 { break }
                if bytes == 0 { firstAudioMs = Date().timeIntervalSince(asked) * 1000 }
                bytes += n; decoded.store(bytes / 8, ordering: .releasing)
            }
            if !failed { if bytes >= Clip.maxFrames * 8 { proc.terminate() }; proc.waitUntilExit() }
            if bytes == 0 { failed = true }
            complete.store(true, ordering: .releasing); done()
        }
    }
    func cancel() { if proc.isRunning { proc.terminate() } }
    var length: Int { decoded.load(ordering: .acquiring) }
}

final class Player: @unchecked Sendable {
    let current = Atomic<UnsafeMutableRawPointer?>(nil)     // read by the audio callback
    let paused = Atomic<Bool>(false)
    var clip: Clip?, queue: [String] = [], retired: [(Date, Clip)] = [], used = false, lastError: String?
    let lock = NSLock()
    let prebuffer = RATE / 4
    func load(_ s: String) {                                // lock held
        used = true; lastError = nil
        let old = clip, c = Clip(s); clip = c
        paused.store(false, ordering: .releasing)
        current.store(Unmanaged.passUnretained(c).toOpaque(), ordering: .releasing)
        if let old { old.cancel(); retired.append((Date(), old)) }
        c.decode {}
    }
    func play(_ s: String, enqueue: Bool) -> String? {
        lock.withLock {
            if enqueue, let c = clip, !(c.complete.load(ordering: .acquiring) && c.pos.load(ordering: .acquiring) >= c.length) { if queue.count >= 8 { return "enqueue queue is full (max 8)" }; queue.append(s); return nil }
            if !enqueue { queue = [] }
            load(s); return nil
        }
    }
    func stop() { lock.withLock { queue = []; drop() } }
    private func drop() {
        current.store(nil, ordering: .releasing)
        if let c = clip { c.cancel(); retired.append((Date(), c)); clip = nil }
    }
    /// Off the audio thread: notice the end, advance the queue, free old clips once the callback cannot hold them.
    func tick() {
        lock.withLock {
            retired.removeAll { Date().timeIntervalSince($0.0) > 1 }
            guard let c = clip, c.complete.load(ordering: .acquiring) else { return }
            if c.failed { lastError = "could not play \(c.source.prefix(60))" } else if c.pos.load(ordering: .acquiring) < c.length || c.seekTo.load(ordering: .acquiring) >= 0 { return }
            if !queue.isEmpty { load(queue.removeFirst()) } else if c.failed { drop() } else { paused.store(true, ordering: .releasing) }   // hold at the end, so it can be scrubbed or replayed
        }
    }
    func state() -> [String: Any] {
        lock.withLock {
            guard used else { return ["state": "stopped", "progressMs": NSNull(), "durationMs": NSNull(), "observed": false] }
            guard let c = clip else { return ["state": "stopped", "progressMs": NSNull(), "durationMs": NSNull(), "error": lastError ?? NSNull()] }
            let s = c.seekTo.load(ordering: .acquiring)
            return ["state": paused.load(ordering: .acquiring) ? "paused" : "playing",
                    "progressMs": (s >= 0 ? s : c.pos.load(ordering: .acquiring)) * 1000 / RATE,
                    "durationMs": c.complete.load(ordering: .acquiring) ? c.length * 1000 / RATE as Any : NSNull(),
                    "firstAudioMs": c.firstAudioMs ?? NSNull()]
        }
    }
    /// Audio callback only.
    func render(_ out: UnsafeMutablePointer<Float>, _ n: Int) {
        guard !paused.load(ordering: .acquiring), let p = current.load(ordering: .acquiring) else { return }
        let c = Unmanaged<Clip>.fromOpaque(p).takeUnretainedValue()
        let have = c.length, done = c.complete.load(ordering: .acquiring)
        var at = c.pos.load(ordering: .relaxed)
        let s = c.seekTo.load(ordering: .acquiring)
        if s >= 0 {
            if s > have, !done { return }                   // wait for the decoder to get there
            at = min(s, have); _ = c.seekTo.compareExchange(expected: s, desired: -1, ordering: .acquiringAndReleasing)
        }
        if !done, have - at < (at == 0 ? prebuffer : n) { return }
        let m = min(n, have - at)
        if m > 0 { for i in 0..<(m * 2) { out[i] += c.pcm[at * 2 + i] } }
        c.pos.store(at + max(m, 0), ordering: .releasing)
    }
}

let players = ["ducked": Player(), "dry": Player(), "speech": Player()]
let list = Array(players.values)
let MIXCAP = RATE * 120
let mix = UnsafeMutablePointer<Float>.allocate(capacity: MIXCAP * 2); mix.initialize(repeating: 0, count: MIXCAP * 2)
let mixPos = Atomic<Int>(0)

func devices() -> [AudioObjectID] {
    var a = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDevices, mScope: kAudioObjectPropertyScopeGlobal, mElement: 0), n: UInt32 = 0
    AudioObjectGetPropertyDataSize(1, &a, 0, nil, &n); var v = [AudioObjectID](repeating: 0, count: Int(n) / 4)
    AudioObjectGetPropertyData(1, &a, 0, nil, &n, &v); return v
}
func name(_ d: AudioObjectID) -> String {
    var a = AudioObjectPropertyAddress(mSelector: kAudioObjectPropertyName, mScope: kAudioObjectPropertyScopeGlobal, mElement: 0), n = UInt32(8), s: Unmanaged<CFString>?
    AudioObjectGetPropertyData(d, &a, 0, nil, &n, &s); return s?.takeRetainedValue() as String? ?? ""
}
let dev = devices().first { name($0) == arg("--out") }!
var proc: AudioDeviceIOProcID?
AudioDeviceCreateIOProcIDWithBlock(&proc, dev, nil) { _, _, _, out, _ in
    let l = UnsafeMutableAudioBufferListPointer(out)
    for b in l { memset(b.mData!, 0, Int(b.mDataByteSize)) }
    let n = Int(l[0].mDataByteSize) / 4 / Int(l[0].mNumberChannels), at = mixPos.load(ordering: .relaxed)
    if at + n > MIXCAP { return }
    for p in list { p.render(mix + at * 2, n) }
    mixPos.store(at + n, ordering: .releasing)
}
AudioDeviceStart(dev, proc)
Thread.detachNewThread { while true { usleep(5000); for p in list { p.tick() } } }

while let line = readLine() {
    guard let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
    let p = players[d["player"] as? String ?? "ducked"]!; var r: [String: Any] = ["id": d["id"]!]
    switch d["cmd"] as! String {
    case "play":
        let s = d["source"] as! String
        if let e = p.play(s, enqueue: d["mode"] as? String == "enqueue") { r["error"] = e }
    case "pause": p.paused.store(true, ordering: .releasing)
    case "resume": p.lock.withLock {                         // from the end, start again
        if let c = p.clip, c.complete.load(ordering: .acquiring), c.pos.load(ordering: .acquiring) >= c.length, c.seekTo.load(ordering: .acquiring) < 0 { c.seekTo.store(0, ordering: .releasing) }
        p.paused.store(false, ordering: .releasing) }
    case "stop": p.stop()
    case "seek": p.lock.withLock { p.clip?.seekTo.store(max(0, d["ms"] as! Int) * RATE / 1000, ordering: .releasing) }
    case "state": r["state"] = p.state()
    case "mark": r["at"] = mixPos.load(ordering: .acquiring)
    case "mix":                                             // mono samples of the mix, for the test to check
        let a = d["at"] as! Int, n = min(d["n"] as! Int, mixPos.load(ordering: .acquiring) - a)
        r["pcm"] = Data(bytes: mix + a * 2, count: max(n, 0) * 8).base64EncodedString()
    default: r["error"] = "unknown"
    }
    reply(r)
}
