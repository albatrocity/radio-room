import Foundation

/// mpv plays the local library, speech, voicemail, and segment themes. The app carries a copy. A build without the
/// runtime needs one from Homebrew, so say when it is missing.
enum MpvPlayer {
    static func check(
        bridgeConfig: [String: Any],
        exists: (String) -> Bool = FileManager.default.isExecutableFile(atPath:)
    ) -> HealthItem? {
        let playsLibrary = (bridgeConfig["services"] as? [String] ?? []).contains("local")
        let device = (bridgeConfig["tts"] as? [String: Any])?["audioDevice"] as? String ?? ""
        let usesEngine = bridgeConfig["audioEngine"] is [String: Any]
        guard playsLibrary || !device.isEmpty || usesEngine else { return nil }
        let configured = (bridgeConfig["mpv"] as? [String: Any])?["path"] as? String ?? ""
        let path = find(configured: configured, exists: exists)
        return HealthItem(
            id: "mpv",
            label: "mpv player",
            ok: path != nil,
            detail: path ?? "Not found. Run \u{201C}brew install mpv\u{201D}, or set its path in Settings → Advanced"
        )
    }

    /// The same search as Bridge's resolveMacBinary, so this check and Bridge agree.
    static func find(
        configured: String,
        bundled: String? = ConfigStore.bundledRuntime?.path,
        exists: (String) -> Bool
    ) -> String? {
        let configured = configured.trimmed
        if configured.contains("/"), exists(configured) { return configured }
        let path = ProcessInfo.processInfo.environment["PATH"] ?? ""
        let folders = [bundled].compactMap { $0 } + ["/opt/homebrew/bin", "/usr/local/bin"] + path.split(separator: ":").map(String.init)
        return folders.map { $0 + "/mpv" }.first(where: exists)
    }
}
