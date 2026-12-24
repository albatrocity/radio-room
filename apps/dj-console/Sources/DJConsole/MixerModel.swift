import Foundation

/// The highest level on one meter.
struct PeakHold: Equatable {
    /// How long the line on the meter stays up.
    static let hold: TimeInterval = 1.5

    /// Since it was last cleared.
    private(set) var top = EngineLevels.silent
    /// The line on the meter.
    private(set) var line = EngineLevels.silent
    private var since = Date.distantPast

    mutating func add(_ db: Double, at time: Date) {
        top = max(top, db)
        if db > line || (db < line && time.timeIntervalSince(since) > Self.hold) {
            line = db
            since = time
        }
    }

    mutating func clear() { top = EngineLevels.silent }
}

/// Levels change many times a second, so they are apart from the rest of the mixer. Otherwise every
/// update would redraw the menus and faders too.
@MainActor
final class MixerLevels: ObservableObject {
    @Published private(set) var now = EngineLevels()
    @Published private(set) var peaks: [MeterID: PeakHold] = [:]

    func update(_ next: EngineLevels, at time: Date = Date()) {
        if next != now { now = next }
        let meters = [.music, .master] + next.strips.indices.map(MeterID.mic) + (next.clips ?? [:]).keys.map(MeterID.clip)
        var held = peaks
        for meter in meters { held[meter, default: PeakHold()].add(next[meter], at: time) }
        if held != peaks { peaks = held }
    }

    func clearPeak(_ meter: MeterID) { peaks[meter]?.clear() }
    func clearPeaks() { for meter in peaks.keys { clearPeak(meter) } }
}

/// The Mixer page's copy of the engine's state. The engine owns the settings and saves them.
@MainActor
final class MixerModel: ObservableObject {
    @Published private(set) var status: EngineStatus?
    @Published private(set) var devices: [EngineDevice] = []
    @Published var error = ""
    let levels = MixerLevels()

    private let client: EngineClient
    /// Changes not sent yet, by path. A slider makes them faster than they can be sent, so only the
    /// newest value of each setting is kept.
    private var waiting: [String: [String: Any]] = [:]
    private var sending = false
    /// Counts changes made and sent, so an answer from before one does not move a control back.
    private var changes = 0

    init(client: EngineClient) {
        self.client = client
    }

    /// Runs while the Mixer page is open.
    func watch() async {
        var tick = 0
        while !Task.isCancelled {
            if tick % 20 == 0 { await refresh() }
            if status != nil, let next = try? await client.levels() { levels.update(next) }
            tick += 1
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
    }

    func refresh() async {
        let before = changes
        let next = try? await client.status()
        if let found = try? await client.devices(), found != devices { devices = found }
        guard before == changes, !sending, !Task.isCancelled else { return }
        if next != status { status = next }
        if next == nil { levels.update(EngineLevels()) }
    }

    // MARK: Recording

    var isRecording: Bool { status?.recording.active ?? false }

    func record(folder: String, name: String) async {
        await recording("Recording did not start") { try await self.client.record(folder: folder, name: name) }
    }

    func stopRecording() async {
        await recording("Could not stop the recording") { try await self.client.stopRecording() }
    }

    private func recording(_ failure: String, _ ask: () async throws -> EngineStatus) async {
        do {
            let next = try await ask()
            changes += 1
            status?.recording = next.recording
            error = ""
        } catch {
            self.error = "\(failure): \(error.localizedDescription)"
        }
    }

    // MARK: Broadcast

    var isOnAir: Bool { status?.broadcast?.isOn ?? false }

    func goLive(
        _ station: StationAddress, password: String, name: String, force: Bool = false, resume: Bool = false
    ) async throws {
        let next = try await client.goLive(station, password: password, name: name, force: force, resume: resume)
        changes += 1
        if status == nil { status = next } else { status?.broadcast = next.broadcast }
    }

    func endBroadcast() async {
        do {
            let next = try await client.endBroadcast()
            changes += 1
            status?.broadcast = next.broadcast
            error = ""
        } catch {
            self.error = "Could not end the broadcast: \(error.localizedDescription)"
        }
    }

    // MARK: Sound check

    func playClip(_ player: String, file: URL) async throws { try await client.playClip(player, file: file) }

    func checkStation(_ station: StationAddress, password: String) async throws {
        try await client.checkStation(station, password: password)
    }

    // MARK: Changes

    func setMonitor(_ uid: String) { change("/api/config", ["monitor": uid]) { $0.monitor = uid } }
    func setMic(_ uid: String) { change("/api/config", ["mic": uid]) { $0.mic = uid } }
    func setMusicGain(_ gain: Double) { change("/api/config", ["programmeGain": gain]) { $0.programmeGain = gain } }
    func setMusicMute(_ on: Bool) { change("/api/config", ["programmeMute": on]) { $0.programmeMute = on } }

    func setBuffer(_ frames: Int) { change("/api/config", ["bufferFrames": frames]) { $0.bufferFrames = frames } }
    func setDesk(_ on: Bool) { change("/api/config", ["desk": on]) { $0.desk = on } }
    func setDeskInterface(_ uid: String) { change("/api/config", ["deskInterface": uid]) { $0.deskInterface = uid } }
    func setDeskOutput(_ first: Int) { change("/api/config", ["deskOutput": first]) { $0.deskOutput = first } }
    func setSend(_ uid: String) { change("/api/config", ["send": uid]) { $0.send = uid } }
    func setDeskReturn(_ first: Int) { change("/api/config", ["deskReturn": first]) { $0.deskReturn = first } }

    func setDucking<Value>(_ setting: WritableKeyPath<EngineStatus.Ducking, Value>, _ name: String, _ value: Value) {
        guard var ducking = status?.ducking else { return }
        ducking[keyPath: setting] = value
        change("/api/ducking", [name: value]) { $0.ducking = ducking }
    }

    /// The engine knows its defaults, so the controls move when it answers.
    func resetDucking() {
        waiting["/api/ducking"] = nil
        change("/api/ducking", ["reset": true]) { _ in }
    }

    func setLoudness<Value>(_ setting: WritableKeyPath<EngineStatus.Loudness, Value>, _ name: String, _ value: Value) {
        guard var loudness = status?.loudness else { return }
        loudness[keyPath: setting] = value
        change("/api/loudness", [name: value]) { $0.loudness = loudness }
    }

    func setGain(_ strip: Int, _ gain: Double) { changeStrip(strip, ["gain": gain]) { $0.gain = gain } }
    func setMute(_ strip: Int, _ on: Bool) { changeStrip(strip, ["mute": on]) { $0.mute = on } }
    func setDucks(_ strip: Int, _ on: Bool) { changeStrip(strip, ["duckAudio": on]) { $0.duckAudio = on } }
    func setHeard(_ strip: Int, _ on: Bool) { changeStrip(strip, ["inMonitor": on]) { $0.inMonitor = on } }
    /// An empty name goes back to the input's number.
    func setName(_ strip: Int, _ name: String) { changeStrip(strip, ["name": name.trimmed]) { $0.name = name.trimmed } }
    func setInput(_ strip: Int, _ input: Int) { changeStrip(strip, ["input": input]) { $0.input = input } }

    func setClipGain(_ player: String, _ gain: Double) { changeClip(player, ["gain": gain]) { $0.gain = gain } }
    func setClipMute(_ player: String, _ on: Bool) { changeClip(player, ["mute": on]) { $0.mute = on } }
    func setClipDucks(_ player: String, _ on: Bool) { changeClip(player, ["duckAudio": on]) { $0.duckAudio = on } }

    private func changeClip(_ player: String, _ body: [String: Any], _ apply: (inout EngineStatus.Clip) -> Void) {
        guard var clip = status?.clips?[player] else { return }
        apply(&clip)
        change("/api/strips/\(player)", body) { $0.clips?[player] = clip }
    }

    func stopClip(_ player: String) async {
        do {
            try await client.stopClip(player)
            error = ""
        } catch {
            self.error = "Could not stop it. \(error.localizedDescription)"
        }
        await refresh()
    }

    /// New mics start muted, so choosing the wrong input cannot surprise anyone.
    func addMic() {
        guard let status, let strip = status.strips.firstIndex(where: { $0.input == 0 }),
              let input = nextInput else { return }
        changeStrip(strip, ["input": input, "mute": true, "gain": 1.0, "name": ""]) {
            $0.input = input
            $0.name = ""
            $0.mute = true
            $0.gain = 1
        }
    }

    func removeMic(_ strip: Int) { setInput(strip, 0) }

    private func changeStrip(_ id: Int, _ body: [String: Any], _ apply: (inout EngineStatus.Strip) -> Void) {
        guard status?.strips.indices.contains(id) == true else { return }
        change("/api/strips/\(id)", body) { apply(&$0.strips[id]) }
    }

    /// Show the change at once, then send it.
    private func change(_ path: String, _ body: [String: Any], _ apply: (inout EngineStatus) -> Void) {
        guard var next = status else { return }
        apply(&next)
        status = next
        changes += 1
        waiting[path, default: [:]].merge(body) { $1 }
        if !sending {
            sending = true
            Task { await send() }
        }
    }

    private func send() async {
        var latest: EngineStatus?
        do {
            while let (path, body) = waiting.first {
                waiting[path] = nil
                latest = try await client.change(path, body)
            }
            error = ""
        } catch {
            waiting = [:]
            latest = nil
            self.error = "The change was not saved. \(error.localizedDescription)"
        }
        sending = false
        // A status read that began before this was sent is out of date too.
        changes += 1
        if let latest { status = latest } else { await refresh() }
    }

    // MARK: What the page shows

    /// Strips in use, by their number in the engine.
    var mics: [(id: Int, strip: EngineStatus.Strip)] {
        (status?.strips ?? []).enumerated().filter { $0.element.input > 0 }.map { ($0.offset, $0.element) }
    }

    var outputs: [EngineDevice] { devices.filter { $0.outputChannels > 0 } }
    var inputs: [EngineDevice] { devices.filter { $0.inputChannels > 0 } }

    /// Devices that can pass the mix to other programs. They hear it through the inputs. The ones in use would
    /// play it twice or feed it back.
    var sendDevices: [EngineDevice] {
        let used = [usesDesk ? status?.deskInterface : status?.monitor, usesDesk ? nil : status?.mic]
            .compactMap { Self.match($0 ?? "", in: devices)?.uid }
        return deskInterfaces.filter { !used.contains($0.uid) && $0.name != status?.monitorDevice && $0.name != status?.micDevice }
    }

    // MARK: Hardware mixer

    static let bufferSizes = [32, 64, 128, 256]

    var usesDesk: Bool { status?.desk ?? false }
    /// Devices a hardware mixer can be wired to: music out and its mix back in, on one clock.
    var deskInterfaces: [EngineDevice] { devices.filter { $0.outputChannels > 1 && $0.inputChannels > 1 } }
    var deskDevice: EngineDevice? { Self.match(status?.deskInterface ?? "", in: deskInterfaces) }

    var deskOutputs: [Int] { Self.pairs(deskDevice?.outputChannels ?? 0) }
    /// Pairs without a mic on them.
    var deskReturns: [Int] {
        let used = Set(mics.map(\.strip.input))
        return Self.pairs(deskDevice?.inputChannels ?? 0).filter { !used.contains($0) && !used.contains($0 + 1) }
    }

    /// The inputs that carry the hardware mixer's mix, which no mic may use.
    var returnInputs: Set<Int> {
        guard usesDesk, let first = status?.deskReturn, first > 0 else { return [] }
        return [first, first + 1]
    }

    /// The first channel of each pair: 1, 3, 5…
    static func pairs(_ channels: Int) -> [Int] { channels < 2 ? [] : Array(stride(from: 1, to: channels, by: 2)) }

    /// How much quieter macOS makes captured music when the Mac plays through more than two channels.
    var musicLossDb: Double? {
        guard let channels = status?.playerChannels, channels > 2 else { return nil }
        return 20 * log10(Double(channels) / 2)
    }

    /// The engine keeps its devices as they are while on air or recording.
    var routingIsFixed: Bool { isOnAir || isRecording }

    /// The engine has no mic open until a strip uses one, so fall back to the chosen device.
    var micChannels: Int {
        guard let status else { return 0 }
        if usesDesk { return deskDevice?.inputChannels ?? 0 }
        if status.micChannels > 0 { return status.micChannels }
        return Self.match(status.mic, in: inputs)?.inputChannels ?? (status.mic.isEmpty ? 1 : 0)
    }

    /// The first input without a strip, or nil when all are used.
    var nextInput: Int? {
        let used = Set(mics.map(\.strip.input)).union(returnInputs)
        return (1...max(micChannels, 1)).first { $0 <= micChannels && !used.contains($0) }
    }

    /// Inputs a strip can move to. Its own stays listed even when the device is missing.
    func inputs(for id: Int) -> [Int] {
        let used = Set(mics.filter { $0.id != id }.map(\.strip.input)).union(returnInputs)
        let own = mics.filter { $0.id == id }.map(\.strip.input)
        return Set(1...max(micChannels, 1)).subtracting(used).union(own).sorted()
    }

    var usesMacSpeakers: Bool {
        guard !usesDesk, let name = status?.monitorDevice else { return false }
        return outputs.first { $0.name == name }?.isMacSpeakers ?? false
    }

    /// The engine accepts a name or a UID. A UID is exact, so it wins.
    static func match(_ chosen: String, in devices: [EngineDevice]) -> EngineDevice? {
        guard !chosen.isEmpty else { return nil }
        return devices.first { $0.uid == chosen } ?? devices.first { $0.name == chosen }
    }
}

/// The engine stores gain as a multiplier. People set it in dB.
enum GainScale {
    static let range = -60.0...12.0

    /// A fader's travel, bottom to top. The levels people mix at get most of it. Meters share it, so
    /// one scale serves both.
    private static let travel: [(db: Double, position: Double)] = [(-60, 0), (-40, 0.14), (-20, 0.4), (0, 0.78), (12, 1)]

    static func position(db: Double) -> Double {
        let db = min(max(db, range.lowerBound), range.upperBound)
        let i = travel.dropFirst().firstIndex { db <= $0.db }!
        let (from, to) = (travel[i - 1], travel[i])
        return from.position + (db - from.db) / (to.db - from.db) * (to.position - from.position)
    }

    static func db(position: Double) -> Double {
        let position = min(max(position, 0), 1)
        let i = travel.dropFirst().firstIndex { position <= $0.position }!
        let (from, to) = (travel[i - 1], travel[i])
        return from.db + (position - from.position) / (to.position - from.position) * (to.db - from.db)
    }

    /// The bottom of the fader is off, not -60 dB.
    static func gain(db: Double) -> Double {
        db <= range.lowerBound ? 0 : pow(10, min(db, range.upperBound) / 20)
    }

    static func db(gain: Double) -> Double {
        gain <= 0 ? range.lowerBound : min(max(20 * log10(gain), range.lowerBound), range.upperBound)
    }

    static func label(db: Double) -> String {
        if db <= range.lowerBound { return "-∞" }
        let rounded = (db * 10).rounded() / 10
        return String(format: rounded > 0 ? "+%.1f" : "%.1f", rounded == 0 ? 0 : rounded)
    }
}

enum RecordingSpace {
    /// 48 kHz, 24-bit, stereo.
    static let bytesPerSecond = 288_000.0
    /// The engine stops recording with this much left (`RESERVE_BYTES` in recorder.rs).
    static let reserve = 200_000_000.0
    static let low: TimeInterval = 30 * 60

    /// How much longer this folder's disk can record, or nil when the folder is missing.
    static func seconds(folder: String) -> TimeInterval? {
        let values = try? FileManager.default.attributesOfFileSystem(forPath: folder)
        return (values?[.systemFreeSize] as? NSNumber).map { seconds(freeBytes: $0.doubleValue) }
    }

    static func seconds(freeBytes: Double) -> TimeInterval {
        max(freeBytes - reserve, 0) / bytesPerSecond
    }

    static func label(_ seconds: TimeInterval) -> String {
        let minutes = Int(seconds / 60)
        if minutes >= 100 * 60 { return "Over 100 hours" }
        return minutes >= 60 ? "\(minutes / 60) hr \(minutes % 60) min" : "\(minutes) min"
    }

    static func clock(_ seconds: TimeInterval) -> String {
        let whole = Int(seconds)
        return String(format: "%d:%02d:%02d", whole / 3600, whole / 60 % 60, whole % 60)
    }

    /// Such as "Listening Room 2026-12-22 19.30". Sorts by date, and a colon is not allowed in a file name.
    static func fileName(title: String, at date: Date = Date()) -> String {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd HH.mm"
        return title.trimmed.ifEmpty("Listening Room") + " " + format.string(from: date)
    }
}
