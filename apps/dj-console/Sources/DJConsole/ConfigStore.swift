import Foundation
import Security

enum ConfigStore {
    static var directory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        return base.appendingPathComponent("ListeningRoomConsole", isDirectory: true)
    }

    static var fileURL: URL {
        directory.appendingPathComponent("config.json")
    }

    static func load() -> ConsoleConfig {
        let url = fileURL
        guard let data = try? Data(contentsOf: url),
              let decoded = try? JSONDecoder().decode(ConsoleConfig.self, from: data)
        else {
            return migrateDefaults(ConsoleConfig.default())
        }
        return migrateDefaults(decoded)
    }

    static func save(_ config: ConsoleConfig) {
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(config) {
            try? data.write(to: fileURL, options: .atomic)
        }
    }

    /// Earlier builds saved the paths they found. Empty now means "find it", so the app can move to the
    /// copies it ships with. A path someone typed is kept.
    static func migrateDefaults(_ config: ConsoleConfig) -> ConsoleConfig {
        var next = config
        if localRemoteLocations.contains(next.localRemoteBinary) { next.localRemoteBinary = "" }
        if navidromeLocations.contains(next.navidromeBinary) { next.navidromeBinary = "" }
        if next.apiBaseURL.isEmpty { next.apiBaseURL = ConsoleConfig.default().apiBaseURL }
        return next
    }

    /// local-remote, Bridge, and Navidrome inside the app, when it was packed with them.
    static let bundledRuntime = Bundle.main.resourceURL?.appendingPathComponent("dj-runtime", isDirectory: true)

    static let localRemoteLocations: [String] = {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return [
            "\(home)/Applications/listening-room-dj-mac/local-remote",
            "\(home)/Dev/radio-room/apps/local-remote/daemon/target/release/local-remote",
            "/usr/local/bin/local-remote",
        ]
    }()

    static let navidromeLocations = ["/opt/homebrew/bin/navidrome", "/usr/local/bin/navidrome"]

    static let audioEngineLocations: [String] = {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return [
            "\(home)/Dev/radio-room/apps/audio-engine/target/release/audio-engine",
            "\(home)/Dev/radio-room/apps/audio-engine/dist/audio-engine",
        ]
    }()

    static var engineTokenURL: URL {
        directory.appendingPathComponent("engine.token")
    }

    /// What the engine remembers between launches: devices, strips, and gains.
    static var engineStateURL: URL {
        directory.appendingPathComponent("engine.json")
    }

    /// A new token for each engine launch. It is required on every call, so a web page cannot use the engine.
    /// The file outlives the console, so a reopened console can still talk to an engine that kept running.
    static func createEngineToken(at url: URL = engineTokenURL) throws {
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            throw APIError.message("Could not create an engine token")
        }
        let manager = FileManager.default
        try manager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        // Private from the moment it exists.
        try? manager.removeItem(at: url)
        let token = Data(bytes.map { String(format: "%02x", $0) }.joined().utf8)
        guard manager.createFile(atPath: url.path, contents: token, attributes: [.posixPermissions: 0o600]) else {
            throw APIError.message("Could not save the engine token")
        }
    }

    static func find(_ name: String, in locations: [String]) -> String {
        let bundled = bundledRuntime.map { [$0.appendingPathComponent(name).path] } ?? []
        return (bundled + locations).first { FileManager.default.isExecutableFile(atPath: $0) } ?? ""
    }
}

extension ConsoleConfig {
    var resolvedLocalRemoteBinary: String {
        localRemoteBinary.trimmed.ifEmpty(ConfigStore.find("local-remote", in: ConfigStore.localRemoteLocations))
    }

    var resolvedNavidromeBinary: String {
        navidromeBinary.trimmed.ifEmpty(ConfigStore.find("navidrome", in: ConfigStore.navidromeLocations))
    }

    var resolvedAudioEngineBinary: String {
        ConfigStore.find("audio-engine", in: ConfigStore.audioEngineLocations)
    }

    static let audioEngineURL = "http://127.0.0.1:18767"
    var audioEngineURL: String { Self.audioEngineURL }
}
