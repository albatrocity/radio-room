import Foundation

/// What has been heard since the check began. It listens to the real players and mics, because a test
/// tone would pass even when Spotify is signed out (ADR 0293).
@MainActor
final class SoundCheck: ObservableObject {
    enum Listening: Equatable { case untried, playing, asked, heard, silent }
    enum Login: Equatable { case untried, trying, accepted, refused(String) }

    /// Music above this counts as heard, and speech has to be a little louder than a quiet room.
    static let musicDb = -50.0
    static let voiceDb = -45.0
    /// Bridge names the playing source every two seconds, so a change of source has to settle first.
    static let settles: TimeInterval = 3
    /// One click or bump is not a voice.
    static let voiceReadings = 10

    @Published private(set) var sources: Set<String> = []
    /// Mic inputs, from 1.
    @Published private(set) var inputs: Set<Int> = []
    @Published var headphones = Listening.untried
    @Published var login = Login.untried

    private var music: (source: String, since: Date, last: Date)?
    private var voice: [Int: Int] = [:]
    private var devices: (monitor: String?, mic: String?, desk: Bool)?

    func reset() {
        (sources, inputs, headphones, login) = ([], [], .untried, .untried)
        (music, voice, devices) = (nil, [:], nil)
    }

    func hear(_ levels: EngineLevels, status: EngineStatus, source: String?, at now: Date = Date()) {
        followDevices(status)
        if levels.programmeDb > Self.musicDb, let source {
            let goesOn = music.map { $0.source == source && now.timeIntervalSince($0.last) < 1.5 } ?? false
            music = (source, goesOn ? music!.since : now, now)
            if now.timeIntervalSince(music!.since) >= Self.settles, !sources.contains(source) { sources.insert(source) }
        }
        for (strip, db) in zip(status.strips, levels.strips) where strip.input > 0 && strip.present && db > Self.voiceDb {
            voice[strip.input, default: 0] += 1
            if voice[strip.input]! >= Self.voiceReadings, !inputs.contains(strip.input) { inputs.insert(strip.input) }
        }
        // Only a hardware mixer can say for itself that the sound arrived.
        if headphones == .playing, status.desk == true, levels.airDb > Self.musicDb { headphones = .heard }
    }

    /// Another device has not been heard yet.
    private func followDevices(_ status: EngineStatus) {
        let next = (monitor: status.monitorDevice, mic: status.micDevice, desk: status.desk ?? false)
        defer { devices = next }
        guard let devices else { return }
        if devices.monitor != next.monitor || devices.desk != next.desk { headphones = .untried }
        if devices.mic != next.mic { (inputs, voice) = ([], [:]) }
    }
}

struct SoundCheckItem: Identifiable, Equatable {
    enum State { case done, todo, problem }
    enum Kind: Hashable { case headphones, music(String), mic(Int), noMic, station }

    var id: Kind
    var label: String
    var state: State
    var detail: String
}

extension SoundCheck {
    /// The check, in the order to do it.
    func items(_ status: EngineStatus, enabled: [String], playing: String?, station: String) -> [SoundCheckItem] {
        [headphoneItem(status)] + enabled.map { musicItem($0, status, playing: playing) }
            + micItems(status) + [stationItem(status, address: station)]
    }

    /// A station is needed only to broadcast, so a rehearsal can go ahead without one.
    static func isReady(_ items: [SoundCheckItem], station: String) -> Bool {
        items.allSatisfy { $0.state == .done || ($0.id == .station && station.isEmpty) }
    }

    private func headphoneItem(_ status: EngineStatus) -> SoundCheckItem {
        let desk = status.desk == true
        let item = { (state: SoundCheckItem.State, detail: String) in
            SoundCheckItem(id: .headphones, label: desk ? "Hardware mixer" : "Headphones", state: state, detail: detail)
        }
        if let fault = status.fault { return item(.problem, fault) }
        guard let device = status.monitorDevice else { return item(.problem, "Not connected") }
        // Heard before the mute still counts.
        if headphones != .heard, status.clips?["speech"]?.mute == true {
            return item(.problem, "Speech is muted in the mixer, so the test sound would be silent")
        }
        switch headphones {
        case .untried: return item(.todo, desk ? "Play a test sound through it" : "Play a test sound and listen for it")
        case .playing: return item(.todo, desk ? "Waiting for the sound to come back…" : "Playing…")
        case .asked: return item(.todo, "Did you hear it in \(device)?")
        case .heard: return item(.done, desk ? "The mix comes back" : device)
        case .silent:
            return item(.problem, desk
                ? "Nothing came back. Check the mixer's levels and the channels in Audio Setup"
                : "Check the volume, and the headphones chosen in Audio Setup")
        }
    }

    private func musicItem(_ source: String, _ status: EngineStatus, playing: String?) -> SoundCheckItem {
        let item = { (state: SoundCheckItem.State, detail: String) in
            SoundCheckItem(id: .music(source), label: Self.name(source), state: state, detail: detail)
        }
        if sources.contains(source) { return item(.done, "Heard") }
        if status.programmeMute == true { return item(.problem, "Music is muted in the mixer") }
        guard playing == source else { return item(.todo, "Play a song from it in the room") }
        return status.programmeSilent
            ? item(.problem, "It is playing, but no sound arrives. Allow Listening Room under System Audio Recording")
            : item(.todo, "Listening…")
    }

    private func micItems(_ status: EngineStatus) -> [SoundCheckItem] {
        let mics = status.strips.enumerated().filter { $0.element.input > 0 }
        guard !mics.isEmpty else {
            return [SoundCheckItem(id: .noMic, label: "Microphone", state: .todo, detail: "None added yet")]
        }
        return mics.map { id, strip in
            let item = { (state: SoundCheckItem.State, detail: String) in
                SoundCheckItem(id: .mic(id), label: strip.title, state: state, detail: detail)
            }
            if status.micPermission == .denied { return item(.problem, "Listening Room may not use the microphone") }
            if !strip.present { return item(.problem, "Not connected") }
            if strip.mute { return item(.problem, "Muted") }
            return inputs.contains(strip.input) ? item(.done, "Heard") : item(.todo, "Say something")
        }
    }

    private func stationItem(_ status: EngineStatus, address: String) -> SoundCheckItem {
        let item = { (state: SoundCheckItem.State, detail: String) in
            SoundCheckItem(id: .station, label: "Station", state: state, detail: detail)
        }
        if status.broadcast?.isOn == true { return item(.done, "On air") }
        if address.isEmpty { return item(.todo, "Not set up. Needed only to broadcast") }
        switch login {
        case .untried: return item(.todo, address)
        case .trying: return item(.todo, "Trying the login…")
        case .accepted: return item(.done, "Accepts the login")
        case .refused(let why): return item(.problem, why)
        }
    }

    static func name(_ source: String) -> String {
        ["spotify": "Spotify", "tidal": "TIDAL", "youtube": "YouTube", "local": "Local library"][source] ?? source
    }
}

/// Two short notes, one after the other.
enum TestSound {
    static let rate = 48_000

    static func file() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("Listening Room Test Sound.wav")
        try wav.write(to: url)
        return url
    }

    static var wav: Data {
        var samples = Data()
        for note in [523.25, 783.99] {
            let length = rate / 2
            for i in 0..<length {
                let t = Double(i) / Double(rate)
                // A quick start and a slow end, so neither clicks.
                let level = 0.25 * min(t / 0.01, 1) * pow(1 - Double(i) / Double(length), 2)
                append(Int16(sin(2 * .pi * note * t) * level * 32767), to: &samples)
            }
        }
        var file = Data("RIFF".utf8)
        append(UInt32(36 + samples.count), to: &file)
        file += Data("WAVEfmt ".utf8)
        append(UInt32(16), to: &file)
        append(UInt16(1), to: &file) // PCM
        append(UInt16(1), to: &file) // mono
        append(UInt32(rate), to: &file)
        append(UInt32(rate * 2), to: &file)
        append(UInt16(2), to: &file)
        append(UInt16(16), to: &file)
        file += Data("data".utf8)
        append(UInt32(samples.count), to: &file)
        return file + samples
    }

    private static func append<Value: FixedWidthInteger>(_ value: Value, to data: inout Data) {
        withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) }
    }
}

extension AppModel {
    /// The music sources Bridge is set to play.
    var enabledSources: [String] {
        guard macSettings.loaded else { return [] }
        return [
            ("spotify", macSettings.serviceSpotify), ("tidal", macSettings.serviceTidal),
            ("youtube", macSettings.serviceYoutube), ("local", macSettings.serviceLocal),
        ].filter(\.1).map(\.0)
    }

    /// Goes the way speech goes: to the headphones, and to the hardware mixer when there is one.
    func playTestSound() async {
        guard !mixer.isOnAir else { return }
        soundCheck.headphones = .playing
        do {
            try await mixer.playClip("speech", file: TestSound.file())
        } catch {
            soundCheck.headphones = .untried
            errorMessage = "The test sound did not play: \(error.localizedDescription)"
            return
        }
        guard mixer.usesDesk else {
            soundCheck.headphones = .asked
            return
        }
        try? await Task.sleep(nanoseconds: 4_000_000_000)
        if soundCheck.headphones == .playing { soundCheck.headphones = .silent }
    }

    /// Tries the login without going on air.
    func checkStation() async {
        guard soundCheck.login != .trying, !mixer.isOnAir else { return }
        soundCheck.login = .trying
        do {
            guard let station, let password = try passwords.password(for: station) else {
                soundCheck.login = .untried
                editingStation = true
                return
            }
            try await mixer.checkStation(station, password: password)
            soundCheck.login = .accepted
        } catch let refusal as EngineClient.StationBusy {
            soundCheck.login = .refused(refusal.why.sentence)
        } catch {
            soundCheck.login = .refused(error.localizedDescription.sentence)
        }
    }
}

private extension String {
    var sentence: String { prefix(1).uppercased() + dropFirst() }
}
