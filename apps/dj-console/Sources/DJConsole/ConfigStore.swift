import Foundation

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
}
