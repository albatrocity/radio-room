import Foundation

/// What the audio engine reports (`apps/audio-engine/src/api.rs`).
struct EngineStatus: Decodable, Equatable {
    enum MicPermission: String, Decodable { case notAsked, denied, allowed }

    struct Strip: Decodable, Equatable {
        /// What the co-host calls it, if anything.
        var name: String?
        /// Input on the mic device, from 1. 0 means the strip is not used.
        var input: Int
        var gain: Double
        var mute: Bool
        var duckAudio: Bool
        var inMonitor: Bool
        /// False when the input is not on the mic that is open.
        var present: Bool

        var title: String { name.flatMap { $0.isEmpty ? nil : $0 } ?? "Mic \(input)" }
    }

    /// A player for clips Bridge sends, such as speech or a segment theme.
    struct Clip: Decodable, Equatable {
        var gain: Double
        var mute: Bool
        var duckAudio: Bool
        var state: String
        /// Why the last one did not play.
        var problem: String?

        var isPlaying: Bool { state == "playing" }
    }

    /// How far voices push the music down.
    struct Ducking: Codable, Equatable {
        var enabled: Bool
        var thresholdDb: Double
        /// The most the music is turned down.
        var maxReductionDb: Double
        var releaseMs: Double
        var attackMs: Double
        var ratio: Double
        var kneeDb: Double
        var lowCutHz: Double

        /// The engine's defaults (`show_defaults` in compressor.rs), for resetting one control.
        static let normal = Ducking(
            enabled: true, thresholdDb: -31.5, maxReductionDb: 40, releaseMs: 1714,
            attackMs: 2.9, ratio: 100, kneeDb: 6, lowCutHz: 80
        )

        /// How far the music drops when the sidechain is this loud. Matches compressor.rs.
        func reduction(at level: Double) -> Double {
            let over = level - thresholdDb
            let above: Double
            if over <= -kneeDb / 2 {
                above = 0
            } else if over >= kneeDb / 2 {
                above = over
            } else {
                above = pow(over + kneeDb / 2, 2) / (2 * kneeDb)
            }
            return min(above * (1 - 1 / max(ratio, 1)), maxReductionDb)
        }
    }

    /// How loud the broadcast and recordings are.
    struct Loudness: Codable, Equatable {
        var maximize: Bool
        /// The mix is raised until this level lands on the ceiling.
        var thresholdDb: Double
        var ceilingDb: Double

        static let normal = Loudness(maximize: false, thresholdDb: -3.3, ceilingDb: -0.6)

        var raisedDb: Double { ceilingDb - thresholdDb }
    }

    struct Recording: Decodable, Equatable {
        var active = false
        /// The file being written, or the last one that was.
        var file: String?
        var seconds = 0.0
        /// Why it stopped by itself, or what went wrong while it carried on.
        var problem: String?
    }

    struct Broadcast: Decodable, Equatable {
        enum State: String, Decodable { case off, connecting, live, reconnecting }

        var state = State.off
        /// Since Go Live.
        var seconds = 0.0
        var drops = 0
        /// Nil while the station does not say.
        var listeners: Int?
        /// The last one the station accepted.
        var title = ""
        var problems: [String] = []

        /// The engine is on air or trying to be.
        var isOn: Bool { state != .off }
    }

    /// The answer to a clip command.
    struct Playing: Decodable { var state: String }

    var running: Bool
    var fault: String?
    /// The device in use. Nil while the chosen one is missing.
    var monitorDevice: String?
    var micDevice: String?
    var micPermission: MicPermission
    var micChannels: Int
    var tappedProcesses: Int
    var programmeSilent: Bool
    /// What was chosen, as a name or UID. Empty follows the Mac.
    var monitor: String
    var mic: String
    var programmeGain: Double
    var strips: [Strip]
    /// The rest is nil from an engine that is older than this app.
    var programmeMute: Bool?
    var ducking: Ducking?
    var loudness: Loudness?
    /// Samples in one audio block, as chosen, and what the device settled on.
    var bufferFrames: Int?
    var bufferInUse: Int?
    /// From a mic to the headphones. With a hardware mixer, from the music going out to it coming back.
    var latencyMs: Double?
    /// Times audio was skipped since the devices were opened.
    var dropouts: Int?
    /// Outputs on the device the Mac plays through.
    var playerChannels: Int?
    /// A hardware mixer makes the mix that goes on air.
    var desk: Bool?
    var deskInterface: String?
    /// The first of a pair of outputs, from 1.
    var deskOutput: Int?
    /// The first of a pair of inputs, from 1. 0 until chosen.
    var deskReturn: Int?
    /// Music goes out to the hardware mixer but nothing comes back.
    var deskSilent: Bool?
    /// The virtual device chosen for a copy of what goes on air, the one in use, and why it is not.
    var send: String?
    var sendDevice: String?
    var sendProblem: String?
    /// By player name. Nil from an engine that is older than this app.
    var clips: [String: Clip]?
    var recording: Recording
    /// Nil from an engine that is older than this app.
    var broadcast: Broadcast?
}

enum MeterID: Hashable {
    case music, master
    case mic(Int)
    case clip(String)
}

struct EngineLevels: Decodable, Equatable {
    var programmeDb = EngineLevels.silent
    var airDb = EngineLevels.silent
    var gainReductionDb = 0.0
    /// Nil from an engine that is older than this app.
    var limitedDb: Double?
    var airLufs: Double?
    var strips: [Double] = []
    var clips: [String: Double]?

    var limited: Double { limitedDb ?? 0 }

    subscript(meter: MeterID) -> Double {
        switch meter {
        case .music: programmeDb
        case .master: airDb
        case .mic(let strip): strips.indices.contains(strip) ? strips[strip] : Self.silent
        case .clip(let player): clips?[player] ?? Self.silent
        }
    }

    static let silent = -120.0
}

struct EngineDevice: Decodable, Equatable, Identifiable {
    var name: String
    var uid: String
    var inputChannels: Int
    var outputChannels: Int

    var id: String { uid }
    /// A live mic beside these feeds back.
    var isMacSpeakers: Bool { uid == "BuiltInSpeakerDevice" }
}

private struct Refusal: Decodable {
    var error: String
    var canForce: Bool?
}

/// Calls the engine. The token is read each time, because every engine launch makes a new one.
struct EngineClient {
    /// Someone may already be on air. Going live again with `force` tries anyway.
    struct StationBusy: Error { var why: String }

    var baseURL: String
    var tokenURL = ConfigStore.engineTokenURL

    func status() async throws -> EngineStatus { try await call("/api/status") }
    func levels() async throws -> EngineLevels { try await call("/api/meters") }

    func devices() async throws -> [EngineDevice] {
        struct Body: Decodable { var devices: [EngineDevice] }
        let body: Body = try await call("/api/devices")
        return body.devices
    }

    func change(_ path: String, _ body: [String: Any]) async throws -> EngineStatus {
        try await call(path, method: "PUT", body: body)
    }

    func playClip(_ player: String, file: URL) async throws {
        let _: EngineStatus.Playing = try await call("/api/clips/\(player)", method: "POST", body: ["source": file.path])
    }

    func stopClip(_ player: String) async throws {
        let _: EngineStatus.Playing = try await call("/api/clips/\(player)/stop", method: "POST")
    }

    // MARK: Soundboard

    func board() async throws -> Board { try await call("/api/soundboard") }

    /// `file` is already in the board's folder.
    func addTile(_ file: String, name: String, color: String, set: Int, cell: Int?) async throws -> Board {
        var body: [String: Any] = ["file": file, "name": name, "color": color, "set": set]
        body["cell"] = cell
        return try await call("/api/soundboard/tiles", method: "POST", body: body)
    }

    func addSet(_ name: String) async throws -> Board {
        try await call("/api/soundboard/sets", method: "POST", body: ["name": name])
    }

    func changeSet(_ id: Int, _ body: [String: Any]) async throws -> Board {
        try await call("/api/soundboard/sets/\(id)", method: "PUT", body: body)
    }

    func removeSet(_ id: Int) async throws -> Board {
        try await call("/api/soundboard/sets/\(id)", method: "DELETE")
    }

    func arrangeTiles(_ cells: [String: Int]) async throws -> Board {
        try await call("/api/soundboard/cells", method: "PUT", body: cells)
    }

    func changeTile(_ file: String, _ body: [String: Any]) async throws -> Board {
        try await call("/api/soundboard/tiles/\(file)", method: "PUT", body: body)
    }

    func removeTile(_ file: String) async throws -> Board {
        try await call("/api/soundboard/tiles/\(file)", method: "DELETE")
    }

    /// `press` or `stop`.
    func fire(_ file: String, _ action: String) async throws -> Board {
        try await call("/api/soundboard/tiles/\(file)/\(action)", method: "POST")
    }

    func setBoardRemote(_ on: Bool) async throws -> Board {
        try await call("/api/soundboard/remote", method: "PUT", body: ["on": on])
    }

    func stopTiles() async throws -> Board { try await call("/api/soundboard/playing", method: "DELETE") }

    func record(folder: String, name: String) async throws -> EngineStatus {
        try await call("/api/recording", method: "POST", body: ["folder": folder, "name": name])
    }

    /// Answers once the file is complete, which an external disk can take a while over.
    func stopRecording() async throws -> EngineStatus {
        try await call("/api/recording", method: "DELETE", timeout: 20)
    }

    /// Answers once the station accepts the login. That can take three slow network calls.
    func goLive(
        _ station: StationAddress, password: String, name: String, force: Bool, resume: Bool
    ) async throws -> EngineStatus {
        try await call("/api/broadcast", method: "POST", body: [
            "host": station.host, "port": station.port, "password": password, "name": name,
            "force": force, "resume": resume,
        ], timeout: 30)
    }

    /// Tries the login without going on air.
    func checkStation(_ station: StationAddress, password: String) async throws {
        let _: EngineStatus = try await call("/api/broadcast/check", method: "POST", body: [
            "host": station.host, "port": station.port, "password": password, "name": "",
        ], timeout: 15)
    }

    func endBroadcast() async throws -> EngineStatus {
        try await call("/api/broadcast", method: "DELETE", timeout: 15)
    }

    private func call<Answer: Decodable>(
        _ path: String, method: String = "GET", body: [String: Any]? = nil, timeout: TimeInterval = 3
    ) async throws -> Answer {
        guard let url = URL(string: baseURL + path) else { throw APIError.message("Bad audio engine URL") }
        let token = (try? String(contentsOf: tokenURL, encoding: .utf8))?.trimmed ?? ""
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpMethod = method
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            if let refusal = try? JSONDecoder().decode(Refusal.self, from: data) {
                if refusal.canForce == true { throw StationBusy(why: refusal.error) }
                throw APIError.message(refusal.error)
            }
            throw APIError.status(code, String(data: data, encoding: .utf8) ?? "")
        }
        return try JSONDecoder().decode(Answer.self, from: data)
    }
}
