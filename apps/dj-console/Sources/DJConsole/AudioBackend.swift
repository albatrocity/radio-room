import CoreAudio
import Foundation

/// One round of answers from the local daemons, read once and shared by everything that needs it.
struct DaemonSnapshot {
    var status: [String: Any]?
    var localConfig: [String: Any]?
    var bridgeConfig: [String: Any]?
    var ducking: Result<[String: Any], Error>
    var soundboardHasTiles = false
    /// Only in Simple mode.
    var engine: EngineStatus?
    /// How long the recording disk lasts. Nil when its folder is missing.
    var recordingSpace: TimeInterval?

    func feature(_ name: String) -> [String: Any] {
        (localConfig?["features"] as? [String: Any])?[name] as? [String: Any] ?? [:]
    }
}

/// Who owns the audio graph (ADR 0275). Everything that differs between Advanced and Simple mode goes
/// through here: the audio half of each daemon config, ducking, and audio health.
protocol AudioBackend: AnyObject {
    var mode: RuntimeMode { get }
    /// Write the audio part of the local-remote `features` config.
    func configure(localRemoteFeatures features: inout [String: Any], settings: MacSettings)
    /// Write the audio part of the Bridge config, such as where speech and ducked clips play.
    func configure(bridge body: inout [String: Any], settings: MacSettings)
    /// The engine Bridge sends speech, voicemail, and themes to. Nil leaves Bridge to play them itself.
    var clipEngine: [String: String]? { get }
    /// Current ducking state, or nil when this backend has no ducking to control.
    func duckingStatus(_ snapshot: DaemonSnapshot) -> DuckingStatus?
    /// Change live ducking controls and return the saved ducking config.
    func updateDucking(config: ConsoleConfig, _ mutate: (inout [String: Any]) -> Void) async throws -> [String: Any]
    func health(config: ConsoleConfig, snapshot: DaemonSnapshot, supervisor: ProcessSupervisor) async -> [HealthItem]
}

/// Settings are written the same way in both modes, so switching never loses the other mode's values.
extension AudioBackend {
    func configure(localRemoteFeatures features: inout [String: Any], settings: MacSettings) {
        // Older packs have no ducking engine, so leave the key out for them.
        if let ducking = features["ducking"] as? [String: Any] {
            features["ducking"] = settings.duckingBody(base: ducking)
        }
    }

    func configure(bridge body: inout [String: Any], settings: MacSettings) {
        let device = normalizeTtsDevice(settings.ttsAudioDevice)
        body["tts"] = device.isEmpty ? [:] : ["audioDevice": device]
    }
}

/// Advanced mode: Audio Hijack, Loopback, and Farrago own the audio. local-remote ducks through Loopback.
final class ExternalAudioBackend: AudioBackend {
    let mode: RuntimeMode = .advanced
    let clipEngine: [String: String]? = nil
    private var farrago = FarragoProbe()

    func duckingStatus(_ snapshot: DaemonSnapshot) -> DuckingStatus? {
        guard case .success(let duck) = snapshot.ducking else { return nil }
        return DuckingStatus(
            enabled: duck["enabled"] as? Bool ?? false,
            running: duck["running"] as? Bool ?? false,
            bypass: duck["bypass"] as? Bool ?? false,
            deviceName: duck["deviceName"] as? String ?? "",
            lastError: duck["lastError"] as? String ?? "",
            gainReductionDb: jsonDouble(duck["gainReductionDb"]),
            sidechainDb: jsonDouble(duck["sidechainDb"]),
            programmeDb: jsonDouble(duck["programmeDb"]),
            thresholdDb: jsonDouble(snapshot.feature("ducking")["thresholdDb"], fallback: -31.5)
        )
    }

    func updateDucking(config: ConsoleConfig, _ mutate: (inout [String: Any]) -> Void) async throws -> [String: Any] {
        let localConfig = try await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/config")!)
        guard let features = localConfig["features"] as? [String: Any],
              var ducking = features["ducking"] as? [String: Any]
        else {
            throw APIError.message("This local-remote build has no ducking engine")
        }
        mutate(&ducking)
        return try await LocalClient.sendJSON(
            URL(string: config.localRemoteURL + "/api/ducking")!,
            method: "PUT",
            body: ducking
        )
    }

    func health(config: ConsoleConfig, snapshot: DaemonSnapshot, supervisor: ProcessSupervisor) async -> [HealthItem] {
        let hijack = supervisor.appRunning(bundleId: "com.rogueamoeba.audiohijack")
        let loopback = supervisor.appRunning(bundleId: "com.rogueamoeba.loopback")
        let device = CoreAudioDevices.names().contains { $0.localizedCaseInsensitiveContains("Ducking") }
        var items = [
            HealthItem(id: "ah", label: "Audio Hijack", ok: hijack, detail: hijack ? "Running" : "Not running"),
            HealthItem(
                id: "loopback",
                label: "Loopback Ducking",
                ok: device,
                detail: device ? "Device present" : (loopback ? "Loopback open, Ducking device missing" : "Ducking device missing")
            ),
        ]
        guard snapshot.status != nil else { return items }

        if snapshot.feature("soundboard")["enabled"] as? Bool == true {
            if farrago.shouldPing(snapshot) {
                _ = try? await LocalClient.sendJSON(
                    URL(string: config.localRemoteURL + "/api/soundboard/ping")!, method: "POST"
                )
            }
            let running = supervisor.appRunning(bundleId: "com.rogueamoeba.farrago")
            let result = farrago.result(appRunning: running, snapshot)
            items.append(HealthItem(id: "farrago", label: "Farrago", ok: result.ok, detail: result.detail))
        }
        items.append(duckingHealth(snapshot))
        if let bridgeConfig = snapshot.bridgeConfig {
            let device = (bridgeConfig["tts"] as? [String: Any])?["audioDevice"] as? String ?? ""
            items.append(
                HealthItem(id: "tts", label: "Speech and theme output", ok: !device.isEmpty, detail: device.ifEmpty("Not set"))
            )
        }
        return items
    }

    private func duckingHealth(_ snapshot: DaemonSnapshot) -> HealthItem {
        let ok: Bool
        let detail: String
        switch snapshot.ducking {
        case .success(let ducking):
            let running = ducking["running"] as? Bool ?? false
            ok = ducking["enabled"] as? Bool == true && running
            if ducking["enabled"] as? Bool != true {
                detail = "Off"
            } else if running {
                detail = "Running on \(ducking["deviceName"] as? String ?? "Ducking")"
            } else {
                detail = ducking["lastError"] as? String ?? "On, but not running"
            }
        case .failure(APIError.status(404, _)):
            (ok, detail) = (false, "Not in this local-remote build")
        case .failure:
            (ok, detail) = (false, "Did not answer")
        }
        return HealthItem(id: "ducking", label: "Ducking engine", ok: ok, detail: detail)
    }
}

/// Simple mode: the app's own engine (ADR 0281) mixes, ducks, and plays to the headphones.
final class BuiltInAudioBackend: AudioBackend {
    let mode: RuntimeMode = .simple
    let clipEngine: [String: String]? = [
        "url": ConsoleConfig.audioEngineURL,
        "tokenFile": ConfigStore.engineTokenURL.path,
    ]

    /// The Mixer page has the engine's controls. The Ducking page is only for Loopback.
    func duckingStatus(_ snapshot: DaemonSnapshot) -> DuckingStatus? { nil }

    func updateDucking(config: ConsoleConfig, _ mutate: (inout [String: Any]) -> Void) async throws -> [String: Any] {
        throw APIError.message("Loopback ducking is only used with Audio Hijack")
    }

    func health(config: ConsoleConfig, snapshot: DaemonSnapshot, supervisor: ProcessSupervisor) async -> [HealthItem] {
        var items = Self.health(snapshot.engine, recordingSpace: snapshot.recordingSpace)
        if let bridgeConfig = snapshot.bridgeConfig {
            let ok = !BridgeClips.differ(bridgeConfig, from: clipEngine)
            items.append(HealthItem(
                id: "tts", label: "Speech and themes", ok: ok,
                detail: ok ? "Play through the mixer" : "Bridge is not using the mixer. Rebuild the app if this stays"
            ))
        }
        return items
    }

    static func health(_ status: EngineStatus?, recordingSpace: TimeInterval?) -> [HealthItem] {
        guard let status else {
            return [HealthItem(id: "engine", label: "Mixer", ok: false, detail: "Not running. Start it on the Mixer page")]
        }
        var items = [HealthItem(id: "engine", label: "Mixer", ok: status.running, detail: status.running ? "Running" : status.fault ?? "Starting…")]
        if status.running, status.desk == true {
            let silent = status.deskSilent == true ? "Music goes out but nothing comes back" : nil
            let problem = status.fault ?? silent
            items.append(HealthItem(
                id: "desk", label: "Hardware mixer", ok: problem == nil, detail: problem ?? status.monitorDevice ?? "Connected"
            ))
        } else if status.running {
            items.append(HealthItem(
                id: "headphones", label: "Headphones", ok: status.monitorDevice != nil,
                detail: status.monitorDevice ?? "Not connected"
            ))
        }
        let mics = status.strips.filter { $0.input > 0 }
        if !mics.isEmpty {
            items.append(micHealth(status, missing: mics.contains { !$0.present }))
        }
        if status.programmeSilent {
            items.append(HealthItem(
                id: "music", label: "Music", ok: false,
                detail: "A player is running but no sound arrives. Check the System Audio Recording permission"
            ))
        }
        if let broadcast = status.broadcast, broadcast.isOn {
            let listeners = broadcast.listeners.map { ", \($0) listening" } ?? ""
            items.append(HealthItem(
                id: "onair", label: "Broadcast", ok: broadcast.problems.isEmpty,
                detail: broadcast.problems.joined(separator: "\n").ifEmpty("On air" + listeners)
            ))
        }
        if let problem = status.recording.problem {
            items.append(HealthItem(id: "recording", label: "Recording", ok: false, detail: problem))
        } else if let recordingSpace {
            items.append(HealthItem(
                id: "recording", label: "Recording space", ok: recordingSpace >= RecordingSpace.low,
                detail: RecordingSpace.label(recordingSpace)
            ))
        }
        return items
    }

    private static func micHealth(_ status: EngineStatus, missing: Bool) -> HealthItem {
        let item = { (ok: Bool, detail: String) in HealthItem(id: "mic", label: "Microphone", ok: ok, detail: detail) }
        switch status.micPermission {
        case .denied: return item(false, "Not allowed in System Settings → Privacy & Security")
        case .notAsked: return item(false, "Waiting for permission")
        case .allowed: break
        }
        guard let device = status.micDevice else { return item(false, "Not connected") }
        return missing ? item(false, "\(device) does not have every chosen input") : item(true, device)
    }
}

enum LoopbackDucking {
    /// What to tell local-remote, or nil to say nothing. An older one does not report `paused`.
    static func pause(status: [String: Any], mode: RuntimeMode) -> Bool? {
        guard let paused = status["paused"] as? Bool else { return nil }
        if mode == .simple { return true }
        return paused ? false : nil
    }
}

/// Which engine Bridge's config sends clips to. Kept apart from the Settings form, because it follows the
/// audio mode and is not something to edit or save.
enum BridgeClips {
    static func differ(_ bridgeConfig: [String: Any], from engine: [String: String]?) -> Bool {
        bridgeConfig["audioEngine"] as? [String: String] != engine
    }

    static func body(_ bridgeConfig: [String: Any], engine: [String: String]?) -> [String: Any] {
        var body = bridgeConfig
        body["audioEngine"] = engine
        return body
    }
}

/// Farrago answers a ping by sending its tiles to local-remote's listen port. OSC is UDP, so a ping that
/// was sent proves nothing: only a message that arrived does.
struct FarragoProbe {
    var interval: TimeInterval = 30
    /// How long after a ping an answer may take before silence counts as a fault.
    var grace: TimeInterval = 5
    private var lastPing: Date?
    private var firstPing: Date?

    mutating func shouldPing(_ snapshot: DaemonSnapshot, now: Date = Date()) -> Bool {
        if let lastPing, now.timeIntervalSince(lastPing) < interval { return false }
        lastPing = now
        firstPing = firstPing ?? now
        return true
    }

    func result(appRunning: Bool, _ snapshot: DaemonSnapshot, now: Date = Date()) -> (ok: Bool, detail: String) {
        guard appRunning else { return (false, "Not running") }
        let heard: Bool
        if snapshot.status?.keys.contains("last_farrago_message_at_ms") == true {
            let at = jsonDouble(snapshot.status?["last_farrago_message_at_ms"]) / 1000
            heard = now.timeIntervalSince1970 - at < interval * 2 + grace
        } else {
            // Older local-remote builds do not say when Farrago last spoke, only what it sent.
            heard = snapshot.soundboardHasTiles
        }
        if heard { return (true, "Running and answering") }
        if let firstPing, now.timeIntervalSince(firstPing) < grace { return (true, "Checking…") }
        return (false, "Running, but not answering. Check its OSC ports")
    }
}

enum CoreAudioDevices {
    static func names() -> [String] {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr else {
            return []
        }
        let count = Int(size) / MemoryLayout<AudioObjectID>.size
        var ids = [AudioObjectID](repeating: 0, count: count)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &ids) == noErr else {
            return []
        }
        return ids.compactMap { id in
            var nameAddress = AudioObjectPropertyAddress(
                mSelector: kAudioObjectPropertyName,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            var cfName: Unmanaged<CFString>?
            var nameSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
            let status = AudioObjectGetPropertyData(id, &nameAddress, 0, nil, &nameSize, &cfName)
            guard status == noErr, let cfName else { return nil }
            return cfName.takeUnretainedValue() as String
        }
    }
}
