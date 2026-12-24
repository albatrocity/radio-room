// Throwaway spike for plans S1-S3. Measures only: no captured audio is written to disk,
// and the output device is fed silence.
import AVFoundation
import CoreAudio
import Foundation
import Synchronization

// MARK: Core Audio helpers
let sysObj = AudioObjectID(kAudioObjectSystemObject)
func addr(_ s: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
    .init(mSelector: s, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}
func get<T>(_ id: AudioObjectID, _ s: AudioObjectPropertySelector, _ initial: T, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> T? {
    var a = addr(s, scope), v = initial, n = UInt32(MemoryLayout<T>.size)
    return AudioObjectGetPropertyData(id, &a, 0, nil, &n, &v) == noErr ? v : nil
}
func ids(_ id: AudioObjectID, _ s: AudioObjectPropertySelector) -> [AudioObjectID] {
    var a = addr(s), n: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(id, &a, 0, nil, &n) == noErr, n > 0 else { return [] }
    var out = [AudioObjectID](repeating: 0, count: Int(n) / 4)
    guard AudioObjectGetPropertyData(id, &a, 0, nil, &n, &out) == noErr else { return [] }
    return Array(out.prefix(Int(n) / 4))
}
func str(_ id: AudioObjectID, _ s: AudioObjectPropertySelector) -> String {
    var a = addr(s), v: Unmanaged<CFString>?, n = UInt32(8)
    guard AudioObjectGetPropertyData(id, &a, 0, nil, &n, &v) == noErr else { return "" }
    return v?.takeRetainedValue() as String? ?? ""
}
func die(_ m: String) -> Never { log(["event": "fatal", "message": m]); exit(1) }
func ok(_ st: OSStatus, _ what: String) { if st != noErr { die("\(what): \(st)") } }
func device(_ name: String) -> AudioObjectID {
    ids(sysObj, kAudioHardwarePropertyDevices).first { str($0, kAudioObjectPropertyName) == name } ?? { die("no device \(name)") }()
}
func parentPid(_ pid: pid_t) -> pid_t {
    var info = proc_bsdinfo()
    let n = Int32(MemoryLayout<proc_bsdinfo>.size)
    return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, n) == n ? pid_t(info.pbi_ppid) : 0
}
/// Audio process objects that are one of `roots` or descend from one.
func audioProcesses(under roots: Set<pid_t>) -> [(AudioObjectID, pid_t, String)] {
    ids(sysObj, kAudioHardwarePropertyProcessObjectList).compactMap { id in
        guard let pid = get(id, kAudioProcessPropertyPID, pid_t(0)) else { return nil }
        var p = pid, hops = 0
        while p > 1, hops < 12 {
            if roots.contains(p) { return (id, pid, str(id, kAudioProcessPropertyBundleID)) }
            p = parentPid(p); hops += 1
        }
        return nil
    }
}

// MARK: Log
nonisolated(unsafe) var logHandle = FileHandle.standardOutput
let logLock = NSLock()
let t0 = Date()
func log(_ d: [String: Any]) {
    var d = d; d["t"] = (Date().timeIntervalSince(t0) * 100).rounded() / 100
    let data = try! JSONSerialization.data(withJSONObject: d, options: [.sortedKeys])
    logLock.withLock { logHandle.write(data + Data([10])) }
}

// MARK: Single-producer single-consumer ring
final class Ring: @unchecked Sendable {
    let cap: Int, buf: UnsafeMutablePointer<Float>
    let w = Atomic<Int>(0), r = Atomic<Int>(0)
    init(_ c: Int) { cap = c; buf = .allocate(capacity: c); buf.initialize(repeating: 0, count: c) }
    var fill: Int { w.load(ordering: .acquiring) - r.load(ordering: .acquiring) }
    @inline(__always) func push(_ v: Float) -> Bool {
        let i = w.load(ordering: .relaxed)
        if i - r.load(ordering: .acquiring) >= cap { return false }
        buf[i % cap] = v; w.store(i + 1, ordering: .releasing); return true
    }
}

/// Flags breaks in a steady sine: x[n] must equal 2cos(w)x[n-1] - x[n-2].
struct GlitchCheck {
    var a: Float = 0, b: Float = 0, peak: Float = 0, glitches = 0, hold = 0
    let k: Float
    init(hz: Double, rate: Double) { k = Float(2 * cos(2 * .pi * hz / rate)) }
    mutating func feed(_ x: Float) {
        let r = abs(x - k * a + b)
        peak = max(abs(x), peak * 0.9999)
        if hold > 0 { hold -= 1 } else if peak > 0.0005, r > peak * 0.08 { glitches += 1; hold = 480 }
        b = a; a = x
    }
}
struct Goertzel {
    var s1 = 0.0, s2 = 0.0, n = 0; let c: Double
    init(hz: Double, rate: Double) { c = 2 * cos(2 * .pi * hz / rate) }
    mutating func feed(_ x: Float) { let s = Double(x) + c * s1 - s2; s2 = s1; s1 = s; n += 1 }
    mutating func db() -> Double {
        let p = max(s1 * s1 + s2 * s2 - c * s1 * s2, 0), m = 2 * p.squareRoot() / Double(max(n, 1))
        s1 = 0; s2 = 0; n = 0
        return (20 * log10(max(m, 1e-9)) * 10).rounded() / 10
    }
}

// MARK: Args
var opt: [String: String] = [:]
do { var i = 1; let a = CommandLine.arguments; while i + 1 < a.count { opt[a[i]] = a[i + 1]; i += 2 } }
if let p = opt["--log"] { FileManager.default.createFile(atPath: p, contents: nil); logHandle = FileHandle(forWritingAtPath: p)! }
let seconds = Double(opt["--seconds"] ?? "10")!

// MARK: Tone player (stand-in for mpv, or a source on another clock)
if let hz = opt["--tone"].flatMap(Double.init) {
    let dev = device(opt["--out"]!), rate = get(dev, kAudioDevicePropertyNominalSampleRate, 0.0)!
    let amp = Float(opt["--amp"] ?? "0.003")!
    let ph = UnsafeMutablePointer<Double>.allocate(capacity: 1); ph.pointee = 0
    var proc: AudioDeviceIOProcID?
    ok(AudioDeviceCreateIOProcIDWithBlock(&proc, dev, nil) { _, _, _, out, _ in
        let l = UnsafeMutableAudioBufferListPointer(out)
        let ch = Int(l[0].mNumberChannels), n = Int(l[0].mDataByteSize) / 4 / ch
        let p = l[0].mData!.assumingMemoryBound(to: Float.self)
        for i in 0..<n {
            let v = amp * Float(sin(ph.pointee)); ph.pointee += 2 * .pi * hz / rate
            if ph.pointee > 2 * .pi { ph.pointee -= 2 * .pi }
            for c in 0..<ch { p[i * ch + c] = v }
        }
    }, "tone proc")
    ok(AudioDeviceStart(dev, proc), "tone start")
    Thread.sleep(forTimeInterval: seconds); exit(0)
}

// MARK: Engine
let mode = opt["--mode"] ?? "aggregate"
let outDev = device(opt["--out"]!), micDev = device(opt["--mic"]!)
let roots = Set((opt["--tap-root"] ?? "").split(separator: ",").compactMap { pid_t($0) })
let hz = (opt["--hz"] ?? "440,1000").split(separator: ",").map { Double($0)! }
let micHz = Double(opt["--mic-hz"] ?? "0")!
let frames = UInt32(opt["--frames"] ?? "128")!

let micAccess = DispatchSemaphore(value: 0)
let before = AVCaptureDevice.authorizationStatus(for: .audio).rawValue
nonisolated(unsafe) var granted = false
AVCaptureDevice.requestAccess(for: .audio) { granted = $0; micAccess.signal() }
micAccess.wait()
log(["event": "mic-permission", "statusBefore": before, "granted": granted, "pid": getpid(), "ppid": getppid()])

let rate = get(outDev, kAudioDevicePropertyNominalSampleRate, 0.0)!
let micRate = get(micDev, kAudioDevicePropertyNominalSampleRate, 0.0)!
log(["event": "devices", "outRate": rate, "micRate": micRate,
     "outClockDomain": get(outDev, kAudioDevicePropertyClockDomain, UInt32(0)) ?? 0,
     "micClockDomain": get(micDev, kAudioDevicePropertyClockDomain, UInt32(0)) ?? 0, "mode": mode])

let desc = CATapDescription(stereoMixdownOfProcesses: audioProcesses(under: roots).map(\.0))
desc.name = "LR engine spike"; desc.isPrivate = true
desc.muteBehavior = opt["--mute"] == "0" ? .unmuted : .mutedWhenTapped
var tap = AudioObjectID(0)
ok(AudioHardwareCreateProcessTap(desc, &tap), "create tap")

let outUID = str(outDev, kAudioDevicePropertyDeviceUID), micUID = str(micDev, kAudioDevicePropertyDeviceUID)
var subs: [[String: Any]] = [[kAudioSubDeviceUIDKey: outUID]]
if mode == "aggregate", micUID != outUID { subs.append([kAudioSubDeviceUIDKey: micUID, kAudioSubDeviceDriftCompensationKey: true]) }
var agg = AudioObjectID(0)
ok(AudioHardwareCreateAggregateDevice([
    kAudioAggregateDeviceNameKey: "LR engine spike", kAudioAggregateDeviceUIDKey: UUID().uuidString,
    kAudioAggregateDeviceMainSubDeviceKey: outUID, kAudioAggregateDeviceIsPrivateKey: true,
    kAudioAggregateDeviceSubDeviceListKey: subs,
    kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: str(tap, kAudioTapPropertyUID), kAudioSubTapDriftCompensationKey: true]],
] as CFDictionary, &agg), "create aggregate")
Thread.sleep(forTimeInterval: 0.3)
do { var a = addr(kAudioDevicePropertyBufferFrameSize), f = frames; ok(AudioObjectSetPropertyData(agg, &a, 0, nil, 4, &f), "buffer size") }

let gaps = Atomic<Int>(0), overloads = Atomic<Int>(0), under = Atomic<Int>(0), lost = Atomic<Int>(0), callbacks = Atomic<Int>(0)
let ppmMilli = Atomic<Int>(0)
func watchOverload(_ d: AudioObjectID) {
    var a = addr(kAudioDeviceProcessorOverload)
    AudioObjectAddPropertyListenerBlock(d, &a, nil) { _, _ in overloads.add(1, ordering: .relaxed) }
}
watchOverload(agg)

let toCheck = Ring(1 << 18)      // interleaved mic, tap
let micRing = Ring(1 << 16)
final class RT: @unchecked Sendable { var next = -1.0; var pos = 0.0; var primed = false; var avg = 0.0; var integ = 0.0; var layout = [Int](repeating: 0, count: 8); var layoutN = 0; var micNext = -1.0 }
let rt = RT()
let target = Double(frames) * 2 + 1024

if mode == "separate" {
    do { var a = addr(kAudioDevicePropertyBufferFrameSize), f = frames; ok(AudioObjectSetPropertyData(micDev, &a, 0, nil, 4, &f), "mic buffer") }
    watchOverload(micDev)
    var p: AudioDeviceIOProcID?
    ok(AudioDeviceCreateIOProcIDWithBlock(&p, micDev, nil) { _, input, when, _, _ in
        let l = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
        let ch = Int(l[0].mNumberChannels), n = Int(l[0].mDataByteSize) / 4 / ch
        guard let d = l[0].mData?.assumingMemoryBound(to: Float.self) else { return }
        let t = when.pointee.mSampleTime
        if rt.micNext >= 0, abs(t - rt.micNext) > 0.5 { gaps.add(1, ordering: .relaxed) }
        rt.micNext = t + Double(n)
        for i in 0..<n where !micRing.push(d[i * ch]) { lost.add(1, ordering: .relaxed) }
    }, "mic proc")
    ok(AudioDeviceStart(micDev, p), "mic start")
}

var proc: AudioDeviceIOProcID?
ok(AudioDeviceCreateIOProcIDWithBlock(&proc, agg, nil) { _, input, when, output, _ in
    callbacks.add(1, ordering: .relaxed)
    for b in UnsafeMutableAudioBufferListPointer(output) { if let d = b.mData { memset(d, 0, Int(b.mDataByteSize)) } }
    let l = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
    if rt.layoutN == 0 { for i in 0..<min(l.count, 8) { rt.layout[i] = Int(l[i].mNumberChannels) }; rt.layoutN = l.count }
    guard l.count > 0, let last = l[l.count - 1].mData?.assumingMemoryBound(to: Float.self) else { return }
    let tch = Int(l[l.count - 1].mNumberChannels), n = Int(l[l.count - 1].mDataByteSize) / 4 / tch
    let t = when.pointee.mSampleTime
    if rt.next >= 0, abs(t - rt.next) > 0.5 { gaps.add(1, ordering: .relaxed) }
    rt.next = t + Double(n)
    var ratio = 1.0
    if mode == "separate" {
        let f = Double(micRing.fill)
        if !rt.primed { if f >= target { rt.primed = true; rt.avg = target; rt.pos = Double(micRing.w.load(ordering: .relaxed)) - target; micRing.r.store(Int(rt.pos), ordering: .releasing) } }
        rt.avg += (f - rt.avg) * 0.002
        let e = (rt.avg - target) / micRate
        if rt.primed, abs(e * 0.2 + rt.integ) < 0.002 { rt.integ += e * Double(n) / rate * 0.02 }
        let corr = max(-0.002, min(0.002, e * 0.2 + rt.integ))
        ratio = micRate / rate * (1 + corr)
        ppmMilli.store(Int(corr * 1e9), ordering: .relaxed)
    }
    let mic0 = l.count > 1 ? l[0].mData?.assumingMemoryBound(to: Float.self) : nil
    let mch = l.count > 1 ? Int(l[0].mNumberChannels) : 1
    for i in 0..<n {
        var m: Float = 0
        if mode == "separate" {
            if rt.primed {
                let base = Int(rt.pos)
                if base + 3 < micRing.w.load(ordering: .acquiring) {
                    let x = Float(rt.pos - Double(base)), c = micRing.cap
                    let a = micRing.buf[base % c], b = micRing.buf[(base + 1) % c], d = micRing.buf[(base + 2) % c], e = micRing.buf[(base + 3) % c]
                    m = b + 0.5 * x * (d - a + x * (2 * a - 5 * b + 4 * d - e + x * (3 * (b - d) + e - a)))
                    rt.pos += ratio
                    micRing.r.store(Int(rt.pos), ordering: .releasing)
                } else { under.add(1, ordering: .relaxed) }
            }
        } else if let mic0 { m = mic0[i * mch] }
        if !toCheck.push(m) || !toCheck.push(last[i * tch]) { lost.add(1, ordering: .relaxed) }
    }
}, "engine proc")
ok(AudioDeviceStart(agg, proc), "engine start")
log(["event": "started", "tapped": audioProcesses(under: roots).map { "\($0.1) \($0.2)" }, "bufferFrames": get(agg, kAudioDevicePropertyBufferFrameSize, UInt32(0)) ?? 0])

// Follow helper restarts by updating the tap in place.
var known = Set(audioProcesses(under: roots).map(\.0))
var tapCheck = GlitchCheck(hz: hz[0], rate: rate), micCheck = GlitchCheck(hz: micHz, rate: rate)
var tones = hz.map { Goertzel(hz: $0, rate: rate) }
var micTone = Goertzel(hz: micHz, rate: rate)
let clipMode = opt["--clips"] != nil      // log the length of each burst of sound, to find lost starts
var burst = 0, quiet = 0
var micPeak: Float = 0, tapPeak: Float = 0, lastReport = Date(), settled = false
let every = Double(opt["--every"] ?? "1")!
func num(_ x: Float) -> Double { (20 * log10(max(Double(x), 1e-9)) * 10).rounded() / 10 }
while Date().timeIntervalSince(t0) < seconds {
    usleep(20_000)
    if !roots.isEmpty {
        let now = audioProcesses(under: roots), set = Set(now.map(\.0))
        if set != known {
            known = set
            desc.processes = Array(set)
            var a = addr(kAudioTapPropertyDescription), d: CATapDescription = desc
            let st = withUnsafeMutablePointer(to: &d) { AudioObjectSetPropertyData(tap, &a, 0, nil, UInt32(MemoryLayout<CATapDescription>.size), $0) }
            log(["event": "tap-updated", "status": st, "tapped": now.map { "\($0.1) \($0.2)" }])
        }
    }
    var r = toCheck.r.load(ordering: .relaxed); let w = toCheck.w.load(ordering: .acquiring)
    while r + 1 < w {
        let m = toCheck.buf[r % toCheck.cap], x = toCheck.buf[(r + 1) % toCheck.cap]; r += 2
        micPeak = max(micPeak, abs(m)); tapPeak = max(tapPeak, abs(x))
        if micHz > 0 { micCheck.feed(m); micTone.feed(m) }
        if clipMode {
            if abs(x) > 0.0002 { burst += quiet + 1; quiet = 0 } else if burst > 0 { quiet += 1; if quiet > 9600 { log(["event": "clip", "capturedMs": burst * 1000 / Int(rate)]); burst = 0; quiet = 0 } }
        }
        tapCheck.feed(x); for i in tones.indices { tones[i].feed(x) }
    }
    toCheck.r.store(r, ordering: .releasing)
    if !settled, Date().timeIntervalSince(t0) > 5 { settled = true; micCheck.glitches = 0; tapCheck.glitches = 0; gaps.store(0, ordering: .relaxed); under.store(0, ordering: .relaxed); overloads.store(0, ordering: .relaxed) }
    if Date().timeIntervalSince(lastReport) >= every {
        lastReport = Date()
        var u = rusage(); getrusage(RUSAGE_SELF, &u)
        var row: [String: Any] = ["event": "s", "tapPeakDb": num(tapPeak), "micPeakDb": num(micPeak), "tapGlitches": tapCheck.glitches,
            "gaps": gaps.load(ordering: .relaxed), "overloads": overloads.load(ordering: .relaxed), "underruns": under.load(ordering: .relaxed),
            "lost": lost.load(ordering: .relaxed), "cpuSec": Double(u.ru_utime.tv_sec + u.ru_stime.tv_sec)]
        for i in tones.indices { row["tap\(Int(hz[i]))Hz"] = tones[i].db() }
        if micHz > 0 { row["micGlitches"] = micCheck.glitches; row["micToneDb"] = micTone.db() }
        if mode == "separate" { row["fill"] = micRing.fill; row["ppm"] = Double(ppmMilli.load(ordering: .relaxed)) / 1000 }
        log(row); micPeak = 0; tapPeak = 0
    }
}
AudioDeviceStop(agg, proc)
log(["event": "done", "layout": Array(rt.layout.prefix(rt.layoutN)), "callbacks": callbacks.load(ordering: .relaxed)])
AudioHardwareDestroyAggregateDevice(agg); AudioHardwareDestroyProcessTap(tap)
