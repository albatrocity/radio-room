import Foundation

/// The Audio checks: the mixer, what is plugged into it, and whether Bridge plays through it.
enum AudioHealth {
    static func items(engine: EngineStatus?, recordingSpace: TimeInterval?, bridgeConfig: [String: Any]?) -> [HealthItem] {
        var items = health(engine, recordingSpace: recordingSpace)
        if let bridgeConfig {
            let ok = BridgeClips.useMixer(bridgeConfig)
            items.append(HealthItem(
                id: "tts", label: "Speech and themes", ok: ok,
                detail: ok
                    ? "Play through the mixer"
                    : "Another program, such as local-remote, started Bridge. Quit it, then choose Start Services"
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

/// Bridge learns where to send speech, voicemail, and themes when it starts, and says so in its config (ADR 0288).
enum BridgeClips {
    static let engine = ["url": ConsoleConfig.audioEngineURL, "tokenFile": ConfigStore.engineTokenURL.path]

    static func useMixer(_ bridgeConfig: [String: Any]) -> Bool {
        bridgeConfig["audioEngine"] as? [String: String] == engine
    }
}
