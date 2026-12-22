import Foundation

/// What the audio engine reports (`apps/audio-engine/src/api.rs`).
struct EngineStatus: Decodable, Equatable {
    enum MicPermission: String, Decodable { case notAsked, denied, allowed }

    struct Strip: Decodable, Equatable {
        /// Input on the mic device, from 1. 0 means the strip is not used.
        var input: Int
        var gain: Double
        var mute: Bool
        var duckAudio: Bool
        var inMonitor: Bool
        /// False when the input is not on the mic that is open.
        var present: Bool
    }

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
}

struct EngineLevels: Decodable, Equatable {
    var programmeDb = EngineLevels.silent
    var airDb = EngineLevels.silent
    var gainReductionDb = 0.0
    var strips: [Double] = []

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

/// Calls the engine. The token is read each time, because every engine launch makes a new one.
struct EngineClient {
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
        try await call(path, body: body)
    }

    private func call<Answer: Decodable>(_ path: String, body: [String: Any]? = nil) async throws -> Answer {
        guard let url = URL(string: baseURL + path) else { throw APIError.message("Bad audio engine URL") }
        let token = (try? String(contentsOf: tokenURL, encoding: .utf8))?.trimmed ?? ""
        var request = URLRequest(url: url, timeoutInterval: 3)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpMethod = "PUT"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            throw APIError.status(code, String(data: data, encoding: .utf8) ?? "")
        }
        return try JSONDecoder().decode(Answer.self, from: data)
    }
}
