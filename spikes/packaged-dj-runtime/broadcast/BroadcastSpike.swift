import AVFoundation
import CoreAudio
import Foundation

struct AudioProcess {
    let objectID: AudioObjectID
    let pid: pid_t
    let bundleID: String
}

struct StereoBuffer {
    var left: [Float] = []
    var right: [Float] = []
    var sampleRate: Double = 48000

    var frameCount: Int { min(left.count, right.count) }

    mutating func append(left l: Float, right r: Float) {
        left.append(l)
        right.append(r)
    }

    func peak() -> Float {
        var p: Float = 0
        for i in 0..<frameCount {
            p = max(p, abs(left[i]), abs(right[i]))
        }
        return p
    }

    func rms(from start: Int, to end: Int) -> Float {
        let a = max(0, start)
        let b = min(frameCount, end)
        guard b > a else { return 0 }
        var sum: Float = 0
        for i in a..<b {
            sum += left[i] * left[i] + right[i] * right[i]
        }
        return sqrt(sum / Float((b - a) * 2))
    }
}

func db(_ lin: Float) -> Float {
    20 * log10(max(lin, 1.0e-20))
}

func fourCC(_ status: OSStatus) -> String {
    let n = UInt32(bitPattern: status)
    let chars = [24, 16, 8, 0].map { shift -> Character in
        let scalar = UnicodeScalar((n >> shift) & 0xff) ?? UnicodeScalar(63)!
        return Character(scalar)
    }
    let printable = chars.allSatisfy { $0.isASCII && !$0.isWhitespace }
    return printable ? String(chars) : "\(status)"
}

func check(_ status: OSStatus, _ label: String) throws {
    if status != noErr {
        throw NSError(domain: "BroadcastSpike", code: Int(status), userInfo: [
            NSLocalizedDescriptionKey: "\(label) failed: \(fourCC(status)) (\(status))",
        ])
    }
}

func propertyData<T>(
    objectID: AudioObjectID,
    selector: AudioObjectPropertySelector,
    scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal,
    value: inout T
) throws {
    var address = AudioObjectPropertyAddress(
        mSelector: selector,
        mScope: scope,
        mElement: kAudioObjectPropertyElementMain
    )
    var size = UInt32(MemoryLayout<T>.size)
    try check(
        AudioObjectGetPropertyData(objectID, &address, 0, nil, &size, &value),
        "get \(selector)"
    )
}

func propertyArray<T>(
    objectID: AudioObjectID,
    selector: AudioObjectPropertySelector
) throws -> [T] {
    var address = AudioObjectPropertyAddress(
        mSelector: selector,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var size: UInt32 = 0
    try check(AudioObjectGetPropertyDataSize(objectID, &address, 0, nil, &size), "size \(selector)")
    let count = Int(size) / MemoryLayout<T>.size
    let ptr = UnsafeMutablePointer<T>.allocate(capacity: count)
    defer { ptr.deallocate() }
    try check(
        AudioObjectGetPropertyData(objectID, &address, 0, nil, &size, ptr),
        "get \(selector)"
    )
    return Array(UnsafeBufferPointer(start: ptr, count: count))
}

func cfStringProperty(
    objectID: AudioObjectID,
    selector: AudioObjectPropertySelector
) throws -> String {
    var address = AudioObjectPropertyAddress(
        mSelector: selector,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    try check(
        AudioObjectGetPropertyData(objectID, &address, 0, nil, &size, &value),
        "cfstring \(selector)"
    )
    return (value?.takeUnretainedValue() as String?) ?? ""
}

func listAudioProcesses() throws -> [AudioProcess] {
    let ids: [AudioObjectID] = try propertyArray(
        objectID: AudioObjectID(kAudioObjectSystemObject),
        selector: kAudioHardwarePropertyProcessObjectList
    )
    return ids.compactMap { id in
        var pid: pid_t = 0
        do {
            try propertyData(objectID: id, selector: kAudioProcessPropertyPID, value: &pid)
        } catch {
            return nil
        }
        let bundle = (try? cfStringProperty(objectID: id, selector: kAudioProcessPropertyBundleID)) ?? ""
        return AudioProcess(objectID: id, pid: pid, bundleID: bundle)
    }
}

func processObjectID(for pid: pid_t) throws -> AudioObjectID {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var inPid = pid
    var objectID = AudioObjectID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    try check(
        AudioObjectGetPropertyData(
            AudioObjectID(kAudioObjectSystemObject),
            &address,
            UInt32(MemoryLayout<pid_t>.size),
            &inPid,
            &size,
            &objectID
        ),
        "translate pid \(pid)"
    )
    if objectID == kAudioObjectUnknown {
        throw NSError(domain: "BroadcastSpike", code: 1, userInfo: [
            NSLocalizedDescriptionKey: "No Core Audio process object for pid \(pid)",
        ])
    }
    return objectID
}

func defaultDeviceUID(selector: AudioObjectPropertySelector) throws -> String {
    var deviceID = AudioObjectID(kAudioObjectUnknown)
    try propertyData(
        objectID: AudioObjectID(kAudioObjectSystemObject),
        selector: selector,
        value: &deviceID
    )
    return try cfStringProperty(objectID: deviceID, selector: kAudioDevicePropertyDeviceUID)
}

final class TapCapture {
    private var tapID = AudioObjectID(kAudioObjectUnknown)
    private var aggregateID = AudioObjectID(kAudioObjectUnknown)
    private var procID: AudioDeviceIOProcID?
    private let lock = NSLock()
    private var buffer = StereoBuffer()
    private var callbackCount = 0
    private(set) var format = AudioStreamBasicDescription()

    func start(processIDs: [AudioObjectID]?, excluding: [AudioObjectID]) throws {
        let desc: CATapDescription
        if let processIDs, !processIDs.isEmpty {
            desc = CATapDescription(stereoMixdownOfProcesses: processIDs)
        } else {
            desc = CATapDescription(stereoGlobalTapButExcludeProcesses: excluding)
        }
        desc.name = "Listening Room Spike Tap"
        desc.uuid = UUID()
        desc.isPrivate = true
        desc.muteBehavior = .unmuted

        try check(AudioHardwareCreateProcessTap(desc, &tapID), "AudioHardwareCreateProcessTap")
        let tapUID = try cfStringProperty(objectID: tapID, selector: kAudioTapPropertyUID)
        try propertyData(objectID: tapID, selector: kAudioTapPropertyFormat, value: &format)
        buffer.sampleRate = format.mSampleRate

        let outputUID = try defaultDeviceUID(selector: kAudioHardwarePropertyDefaultOutputDevice)
        let aggregateUID = UUID().uuidString
        let description: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Listening Room Spike Aggregate",
            kAudioAggregateDeviceUIDKey: aggregateUID,
            kAudioAggregateDeviceMainSubDeviceKey: outputUID,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            "tapautostart": false,
            kAudioAggregateDeviceTapListKey: [
                [
                    kAudioSubTapUIDKey: tapUID,
                    kAudioSubTapDriftCompensationKey: true,
                ],
            ],
        ]

        try check(
            AudioHardwareCreateAggregateDevice(description as CFDictionary, &aggregateID),
            "AudioHardwareCreateAggregateDevice"
        )

        let queue = DispatchQueue(label: "club.listeningroom.broadcast-spike.tap")
        var createdProc: AudioDeviceIOProcID?
        try check(
            AudioDeviceCreateIOProcIDWithBlock(&createdProc, aggregateID, queue) { [weak self] _, inputData, _, _, _ in
                self?.consume(inputData)
            },
            "AudioDeviceCreateIOProcIDWithBlock"
        )
        procID = createdProc
        try check(AudioDeviceStart(aggregateID, procID), "AudioDeviceStart")
    }

    private func consume(_ inputData: UnsafePointer<AudioBufferList>) {
        let abl = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inputData))
        lock.lock()
        defer { lock.unlock() }
        callbackCount += 1

        if abl.count >= 2, abl[0].mNumberChannels == 1, abl[1].mNumberChannels == 1 {
            let frames = Int(abl[0].mDataByteSize) / MemoryLayout<Float>.size
            let l = abl[0].mData?.assumingMemoryBound(to: Float.self)
            let r = abl[1].mData?.assumingMemoryBound(to: Float.self)
            for i in 0..<frames {
                buffer.append(left: l?[i] ?? 0, right: r?[i] ?? 0)
            }
            return
        }

        guard let first = abl.first, let data = first.mData else { return }
        let channels = Int(first.mNumberChannels)
        let frames = Int(first.mDataByteSize) / (MemoryLayout<Float>.size * max(channels, 1))
        let samples = data.assumingMemoryBound(to: Float.self)
        if channels <= 1 {
            for i in 0..<frames {
                let s = samples[i]
                buffer.append(left: s, right: s)
            }
        } else {
            for i in 0..<frames {
                buffer.append(left: samples[i * channels], right: samples[i * channels + 1])
            }
        }
    }

    func snapshot() -> (StereoBuffer, Int) {
        lock.lock()
        defer { lock.unlock() }
        return (buffer, callbackCount)
    }

    func stop() {
        if aggregateID != kAudioObjectUnknown, let procID {
            AudioDeviceStop(aggregateID, procID)
            AudioDeviceDestroyIOProcID(aggregateID, procID)
        }
        if aggregateID != kAudioObjectUnknown {
            AudioHardwareDestroyAggregateDevice(aggregateID)
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
        }
        procID = nil
        aggregateID = kAudioObjectUnknown
        tapID = kAudioObjectUnknown
    }
}

final class MicCapture {
    private let engine = AVAudioEngine()
    private let lock = NSLock()
    private var buffer = StereoBuffer()

    func start() throws {
        let input = engine.inputNode
        let format = input.inputFormat(forBus: 0)
        buffer.sampleRate = format.sampleRate
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] pcm, _ in
            self?.consume(pcm)
        }
        try engine.start()
    }

    private func consume(_ pcm: AVAudioPCMBuffer) {
        guard let channels = pcm.floatChannelData else { return }
        let frames = Int(pcm.frameLength)
        let channelCount = Int(pcm.format.channelCount)
        lock.lock()
        defer { lock.unlock() }
        for i in 0..<frames {
            let l = channels[0][i]
            let r = channelCount > 1 ? channels[1][i] : l
            buffer.append(left: l, right: r)
        }
    }

    func snapshot() -> StereoBuffer {
        lock.lock()
        defer { lock.unlock() }
        return buffer
    }

    func stop() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }
}

struct DuckParams {
    var thresholdDb: Float = -31.5
    var ratio: Float = 100
    var attackMs: Float = 2.9
    var releaseMs: Float = 1714
    var kneeDb: Float = 6
    var hpfHz: Float = 80
}

final class SidechainCompressor {
    private var envelopeDb: Float = -120
    private var attackCoef: Float = 0
    private var releaseCoef: Float = 0
    private var hpfA: Float = 0
    private var x1L: Float = 0
    private var y1L: Float = 0
    private var x1R: Float = 0
    private var y1R: Float = 0

    init(sampleRate: Float, params: DuckParams) {
        attackCoef = timeCoef(params.attackMs, sampleRate)
        releaseCoef = timeCoef(params.releaseMs, sampleRate)
        if params.hpfHz > 0 {
            let rc = 1 / (2 * Float.pi * params.hpfHz)
            let dt = 1 / sampleRate
            hpfA = rc / (rc + dt)
        }
    }

    func process(progL: Float, progR: Float, keyL: Float, keyR: Float, params: DuckParams) -> (Float, Float, Float) {
        let kl = hpf(keyL, x1: &x1L, y1: &y1L)
        let kr = hpf(keyR, x1: &x1R, y1: &y1R)
        let keyDb = db(max(abs(kl), abs(kr)))
        let coef = keyDb > envelopeDb ? attackCoef : releaseCoef
        envelopeDb += coef * (keyDb - envelopeDb)
        let gr = softKnee(envelopeDb, params)
        let gain = pow(10, -gr / 20)
        return (progL * gain, progR * gain, gr)
    }

    private func hpf(_ x: Float, x1: inout Float, y1: inout Float) -> Float {
        if hpfA <= 0 { return x }
        let y = hpfA * (y1 + x - x1)
        x1 = x
        y1 = y
        return y
    }
}

func timeCoef(_ ms: Float, _ sampleRate: Float) -> Float {
    let t = Double(max(ms, 0.01)) / 1000
    return Float(1 - exp(-1 / (t * Double(sampleRate))))
}

func softKnee(_ levelDb: Float, _ params: DuckParams) -> Float {
    let over = levelDb - params.thresholdDb
    let knee = max(params.kneeDb, 0)
    let compressed: Float
    if knee <= 0 {
        compressed = max(over, 0)
    } else if over < -knee / 2 {
        compressed = 0
    } else if over > knee / 2 {
        compressed = over
    } else {
        let x = over + knee / 2
        compressed = (x * x) / (2 * knee)
    }
    if compressed <= 0 { return 0 }
    return compressed * (1 - 1 / max(params.ratio, 1))
}

func resample(_ src: StereoBuffer, to rate: Double, frames: Int) -> StereoBuffer {
    var out = StereoBuffer()
    out.sampleRate = rate
    out.left = Array(repeating: 0, count: frames)
    out.right = Array(repeating: 0, count: frames)
    guard src.frameCount > 1, src.sampleRate > 0 else { return out }
    let ratio = src.sampleRate / rate
    for i in 0..<frames {
        let pos = Double(i) * ratio
        let i0 = min(Int(pos), src.frameCount - 1)
        let i1 = min(i0 + 1, src.frameCount - 1)
        let frac = Float(pos - Double(i0))
        out.left[i] = src.left[i0] + (src.left[i1] - src.left[i0]) * frac
        out.right[i] = src.right[i0] + (src.right[i1] - src.right[i0]) * frac
    }
    return out
}

func writeWav(_ buffer: StereoBuffer, to url: URL) throws {
    let frames = buffer.frameCount
    var data = Data()
    func appendASCII(_ s: String) { data.append(contentsOf: s.utf8) }
    func appendU16(_ v: UInt16) { var le = v.littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }
    func appendU32(_ v: UInt32) { var le = v.littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }

    let dataSize = UInt32(frames * 4)
    appendASCII("RIFF")
    appendU32(36 + dataSize)
    appendASCII("WAVE")
    appendASCII("fmt ")
    appendU32(16)
    appendU16(1)
    appendU16(2)
    appendU32(UInt32(buffer.sampleRate))
    appendU32(UInt32(buffer.sampleRate) * 4)
    appendU16(4)
    appendU16(16)
    appendASCII("data")
    appendU32(dataSize)
    for i in 0..<frames {
        var lv = Int16(max(-1, min(1, buffer.left[i])) * 32767).littleEndian
        var rv = Int16(max(-1, min(1, buffer.right[i])) * 32767).littleEndian
        withUnsafeBytes(of: &lv) { data.append(contentsOf: $0) }
        withUnsafeBytes(of: &rv) { data.append(contentsOf: $0) }
    }
    try data.write(to: url)
}

func mixShow(
    programme: StereoBuffer,
    voiceDuckOn: StereoBuffer,
    voiceDuckOff: StereoBuffer,
    duckOnForSecondVoice: Bool
) -> (mix: StereoBuffer, ducked: StereoBuffer, maxGR: Float, mixPeak: Float, limiterHits: Int) {
    let params = DuckParams()
    let sr = Float(programme.sampleRate)
    let comp = SidechainCompressor(sampleRate: sr, params: params)
    var mix = StereoBuffer()
    var ducked = StereoBuffer()
    mix.sampleRate = programme.sampleRate
    ducked.sampleRate = programme.sampleRate
    var maxGR: Float = 0
    var mixPeak: Float = 0
    var limiterHits = 0
    let ceiling: Float = 0.89

    for i in 0..<programme.frameCount {
        let v1l = i < voiceDuckOn.frameCount ? voiceDuckOn.left[i] : 0
        let v1r = i < voiceDuckOn.frameCount ? voiceDuckOn.right[i] : 0
        let v2l = i < voiceDuckOff.frameCount ? voiceDuckOff.left[i] : 0
        let v2r = i < voiceDuckOff.frameCount ? voiceDuckOff.right[i] : 0
        var keyL = v1l
        var keyR = v1r
        if duckOnForSecondVoice {
            keyL += v2l
            keyR += v2r
        }
        let (dl, dr, gr) = comp.process(
            progL: programme.left[i],
            progR: programme.right[i],
            keyL: keyL,
            keyR: keyR,
            params: params
        )
        maxGR = max(maxGR, gr)
        ducked.append(left: dl, right: dr)
        var outL = dl + v1l + v2l
        var outR = dr + v1r + v2r
        let peak = max(abs(outL), abs(outR))
        if peak > ceiling {
            let g = ceiling / peak
            outL *= g
            outR *= g
            limiterHits += 1
        }
        mixPeak = max(mixPeak, abs(outL), abs(outR))
        mix.append(left: outL, right: outR)
    }
    return (mix, ducked, maxGR, mixPeak, limiterHits)
}

func tone(sampleRate: Double, frames: Int, hz: Double, amp: Float, start: Int, end: Int) -> StereoBuffer {
    var buf = StereoBuffer()
    buf.sampleRate = sampleRate
    buf.left = Array(repeating: 0, count: frames)
    buf.right = Array(repeating: 0, count: frames)
    let from = max(0, min(start, frames))
    let to = max(from, min(end, frames))
    for i in from..<to {
        let s = amp * Float(sin(2 * Double.pi * hz * Double(i) / sampleRate))
        buf.left[i] = s
        buf.right[i] = s
    }
    return buf
}

func requestMicAccess() async -> Bool {
    await withCheckedContinuation { cont in
        AVCaptureDevice.requestAccess(for: .audio) { granted in
            cont.resume(returning: granted)
        }
    }
}

@main
struct BroadcastSpike {
    static func main() async {
        do {
            try await run()
        } catch {
            fputs("SPIKE_FAIL \(error.localizedDescription)\n", stderr)
            exit(1)
        }
    }

    static func run() async throws {
        let args = CommandLine.arguments
        let outDir = URL(fileURLWithPath: args.count > 1 && args[1] != "list" ? args[1] : "/tmp/lr-broadcast-spike/out")
        try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
        let seconds = args.count > 2 ? (Double(args[2]) ?? 8) : 8
        let targetSpec = args.count > 3 ? args[3] : ""
        let targetBundle = targetSpec.hasPrefix("bundle:") ? String(targetSpec.dropFirst(7)) : ""
        let targetPids: [pid_t] = targetBundle.isEmpty
            ? targetSpec.split(separator: ",").compactMap { pid_t($0) }
            : []

        print("macOS \(ProcessInfo.processInfo.operatingSystemVersionString)")
        print("Listing Core Audio processes...")
        let processes = try listAudioProcesses()
        for p in processes {
            print("  process object=\(p.objectID) pid=\(p.pid) bundle=\(p.bundleID)")
        }
        if args.count > 1, args[1] == "list" {
            return
        }

        print("Requesting microphone access...")
        let micGranted = await requestMicAccess()
        print("Microphone granted: \(micGranted)")

        let tap = TapCapture()
        var resolvedPids = targetPids
        if !targetBundle.isEmpty {
            for attempt in 1...20 {
                let matches = try listAudioProcesses().filter { $0.bundleID == targetBundle || $0.bundleID.hasPrefix(targetBundle) }
                if !matches.isEmpty {
                    resolvedPids = matches.map(\.pid)
                    print("Bundle \(targetBundle) matched pids \(resolvedPids)")
                    break
                }
                print("Waiting for bundle \(targetBundle) (attempt \(attempt))")
                try await Task.sleep(nanoseconds: 250_000_000)
            }
            if resolvedPids.isEmpty {
                throw NSError(domain: "BroadcastSpike", code: 1, userInfo: [
                    NSLocalizedDescriptionKey: "No Core Audio process for bundle \(targetBundle)",
                ])
            }
        }

        if !resolvedPids.isEmpty {
            var objectIDs: [AudioObjectID] = []
            for targetPid in resolvedPids {
                var objectID = AudioObjectID(kAudioObjectUnknown)
                for attempt in 1...20 {
                    if let found = try? processObjectID(for: targetPid) {
                        objectID = found
                        break
                    }
                    print("Waiting for Core Audio process object for pid \(targetPid) (attempt \(attempt))")
                    try await Task.sleep(nanoseconds: 250_000_000)
                }
                if objectID == kAudioObjectUnknown {
                    throw NSError(domain: "BroadcastSpike", code: 1, userInfo: [
                        NSLocalizedDescriptionKey: "No Core Audio process object for pid \(targetPid)",
                    ])
                }
                print("Tapping pid \(targetPid) object \(objectID)")
                objectIDs.append(objectID)
            }
            try tap.start(processIDs: objectIDs, excluding: [])
        } else {
            let selfID = try processObjectID(for: getpid())
            print("Global tap excluding self object \(selfID)")
            try tap.start(processIDs: nil, excluding: [selfID])
        }
        print("Tap started; waiting for callbacks / permission prompt...")

        let mic = MicCapture()
        if micGranted {
            try mic.start()
            print("Mic capture started")
        }

        print("Capturing for \(seconds)s...")
        try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
        let (programmeRaw, callbacks) = tap.snapshot()
        let format = tap.format
        tap.stop()
        let micRaw = micGranted ? mic.snapshot() : StereoBuffer()
        if micGranted { mic.stop() }

        print("Tap callbacks: \(callbacks)")
        print("Tap format: rate=\(format.mSampleRate) channels=\(format.mChannelsPerFrame) bits=\(format.mBitsPerChannel) flags=\(format.mFormatFlags)")
        print(String(format: "Programme frames=%d peak=%.4f (%.1f dBFS) rms=%.4f", programmeRaw.frameCount, programmeRaw.peak(), db(programmeRaw.peak()), programmeRaw.rms(from: 0, to: programmeRaw.frameCount)))
        print(String(format: "Mic frames=%d peak=%.4f (%.1f dBFS)", micRaw.frameCount, micRaw.peak(), db(micRaw.peak())))

        try writeWav(programmeRaw, to: outDir.appendingPathComponent("programme.wav"))
        if micRaw.frameCount > 0 {
            try writeWav(micRaw, to: outDir.appendingPathComponent("mic.wav"))
        }

        if programmeRaw.peak() < 0.0005 {
            print("WARNING: programme tap is near silence. Permission may have been denied, or the target process was not playing.")
        }

        let rate = programmeRaw.sampleRate > 0 ? programmeRaw.sampleRate : 48000
        let frames = max(programmeRaw.frameCount, Int(rate * seconds))
        var programme = programmeRaw
        if programme.frameCount < frames {
            programme.left.append(contentsOf: Array(repeating: 0, count: frames - programme.frameCount))
            programme.right.append(contentsOf: Array(repeating: 0, count: frames - programme.frameCount))
        }

        let voice1Source = micRaw.frameCount > 0 ? micRaw : tone(sampleRate: rate, frames: frames, hz: 440, amp: 0.2, start: Int(rate * 1), end: Int(rate * 3))
        let voice1 = resample(voice1Source, to: rate, frames: frames)
        let voice2 = tone(sampleRate: rate, frames: frames, hz: 880, amp: 0.35, start: Int(rate * 4.5), end: Int(rate * 7.5))
        try writeWav(voice1, to: outDir.appendingPathComponent("voice1.wav"))
        try writeWav(voice2, to: outDir.appendingPathComponent("voice2.wav"))

        let duckOff = mixShow(programme: programme, voiceDuckOn: voice1, voiceDuckOff: voice2, duckOnForSecondVoice: false)
        let duckOn = mixShow(programme: programme, voiceDuckOn: voice1, voiceDuckOff: voice2, duckOnForSecondVoice: true)

        try writeWav(duckOff.mix, to: outDir.appendingPathComponent("mix-voice2-duck-off.wav"))
        try writeWav(duckOn.mix, to: outDir.appendingPathComponent("mix-voice2-duck-on.wav"))
        try writeWav(duckOff.ducked, to: outDir.appendingPathComponent("programme-ducked-voice2-off.wav"))
        try writeWav(duckOn.ducked, to: outDir.appendingPathComponent("programme-ducked-voice2-on.wav"))

        let windowStart = Int(rate * 5.0)
        let windowEnd = Int(rate * 7.0)
        let progOff = duckOff.ducked.rms(from: windowStart, to: windowEnd)
        let progOn = duckOn.ducked.rms(from: windowStart, to: windowEnd)
        print(String(format: "Voice2 window programme RMS duck-off=%.4f (%.1f dB) duck-on=%.4f (%.1f dB)", progOff, db(progOff), progOn, db(progOn)))
        print(String(format: "Max GR duck-off=%.1f dB duck-on=%.1f dB", duckOff.maxGR, duckOn.maxGR))
        print(String(format: "Mix peak duck-off=%.3f duck-on=%.3f limiterHits off/on=%d/%d", duckOff.mixPeak, duckOn.mixPeak, duckOff.limiterHits, duckOn.limiterHits))

        let duckWorked = programmeRaw.peak() >= 0.0005 && progOn < progOff * 0.7 && duckOn.maxGR > duckOff.maxGR + 3
        print(duckWorked ? "DUCK_TOGGLE_PASS" : "DUCK_TOGGLE_FAIL")
        print("Wrote captures to \(outDir.path)")
        if programmeRaw.peak() < 0.0005 {
            exit(2)
        }
    }
}
