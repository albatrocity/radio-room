import AppKit

/// Starting the local services, pointing them at a room, and keeping them up.
extension AppModel {
    func startServices() async {
        guard !busy else { return }
        busy = true
        errorMessage = ""
        defer { busy = false }
        do {
            let roomId = config.lastRoomId
            let warning = try await bringUp(roomId: roomId.isEmpty ? nil : roomId, sources: nil)
            report(warning, success: "Services ready")
        } catch {
            errorMessage = error.localizedDescription
        }
        await refreshHealth()
    }

    /// Setup needs only the mixer, before there is a room.
    func startMixer() async {
        guard !busy, mixer.status == nil else { return }
        busy = true
        errorMessage = ""
        defer { busy = false }
        do {
            try await supervisor.ensureAudioEngine(config: config)
        } catch {
            errorMessage = error.localizedDescription
        }
        await mixer.refresh()
    }

    /// The button that starts what is down, or nil when nothing is. Each service can be down by itself.
    static func serviceAction(bridge: BridgeLink, engineRuns: Bool, libraryDown: Bool) -> String? {
        if bridge == .stopped || !engineRuns || libraryDown { return "Start Services" }
        return bridge == .linked ? nil : "Link Bridge"
    }

    func report(_ warning: String?, success: String) {
        if let warning {
            errorMessage = warning
        } else {
            statusMessage = success
        }
    }

    /// Start what is down, point Bridge at the room, and link it.
    /// Returns a warning when the room works but the local library does not.
    func bringUp(roomId: String?, sources: [String]?) async throws -> String? {
        try await supervisor.ensureAudioEngine(config: config)
        try await supervisor.ensureBridge(config: config)
        guard let roomId else { return nil }

        let before = try await bridgeConfig()
        guard (before["deviceIngressSecret"] as? String)?.trimmed.isEmpty == false else {
            throw APIError.message(
                "This Mac has no ingress secret, so Bridge cannot reach the server. Enter it in Settings → Advanced. It is DEVICE_INGRESS_SECRET on the API."
            )
        }
        var body = Self.point(before, at: roomId, apiBaseURL: config.apiBaseURL, sources: sources)
        let playsLibrary = (body["services"] as? [String] ?? []).contains("local")
        let warning = playsLibrary ? await prepareLibrary(&body) : nil
        let saved = try await saveBridgeConfig(body)
        if playsLibrary {
            acceptedLibraryLogin = nil
            libraryLogin = .init(username: "", password: "")
        }
        if !(before as NSDictionary).isEqual(to: saved) {
            try await supervisor.restartBridge(config: config)
        }
        syncSettings(with: saved)
        try await linkBridge(roomId: roomId)
        return warning
    }

    /// Bridge's config with this room and server set. Nil or no sources leaves the ones it has.
    static func point(_ bridge: [String: Any], at roomId: String, apiBaseURL: String, sources: [String]?) -> [String: Any] {
        var body = bridge
        body["defaultRoomId"] = roomId
        body["apiBaseUrl"] = apiBaseURL
        if let sources, !sources.isEmpty { body["services"] = sources }
        return body
    }

    private func linkBridge(roomId: String) async throws {
        try await withRoomSocket(roomId: roomId) {
            try await socket.request(
                "LINK_MEDIA_BRIDGE",
                success: "LINK_MEDIA_BRIDGE_SUCCESS",
                failures: ["LINK_MEDIA_BRIDGE_FAILURE", "ERROR_OCCURRED"],
                timeout: 15
            )
        }
        let status = try? await LocalClient.getJSON(Self.bridge("/api/status"))
        if status?["connected"] as? Bool == true, status?["roomId"] as? String == roomId { return }
        _ = try? await LocalClient.sendJSON(Self.bridge("/api/connect"), method: "POST", body: ["roomId": roomId])
    }

    // MARK: Local library

    /// Setup checks the library before it moves on, while the login can still be typed there.
    /// Returns false when a login is needed. Any other problem is shown but does not hold Setup up,
    /// because the other sources still work.
    func checkLibraryLogin() async -> Bool {
        guard !busy else { return false }
        busy = true
        errorMessage = ""
        defer { busy = false }
        saveConfig()
        do {
            try await supervisor.ensureNavidrome(config: config)
            let client = NavidromeClient(baseURL: config.navidromeURL)
            let typed = libraryLoginNeeded != nil && libraryLogin.isComplete ? libraryLogin : nil
            if let account = typed ?? acceptedLibraryLogin {
                _ = try await client.scan(account: account)
                acceptedLibraryLogin = account
            } else if let account = await savedLibraryAccount() {
                libraryLogin.username = account.username
                _ = try await client.scan(account: account)
            } else if try await client.hasAccount() == true {
                libraryLoginNeeded = .existingAccount
                return false
            }
            libraryLoginNeeded = nil
        } catch NavidromeClient.AccountError.wrongPassword {
            acceptedLibraryLogin = nil
            libraryLoginNeeded = .refused
            return false
        } catch {
            errorMessage = "The local library is not ready. \(error.localizedDescription)"
        }
        return true
    }

    /// Bridge's login, from its file when it is not running yet.
    private func savedLibraryAccount() async -> NavidromeClient.Account? {
        var bridge = try? await bridgeConfig()
        if bridge == nil {
            let file = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".config/listening-room-bridge/config.json")
            bridge = (try? Data(contentsOf: file))
                .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        }
        return Self.libraryAccount(bridge?["navidrome"] as? [String: Any] ?? [:])
    }

    /// Start Navidrome and make sure Bridge has an account for it. A failure is a warning, because the
    /// other sources still work.
    private func prepareLibrary(_ bridge: inout [String: Any]) async -> String? {
        var navidrome = bridge["navidrome"] as? [String: Any] ?? [:]
        navidrome["musicFolder"] = config.musicFolder
        navidrome["url"] = config.navidromeURL
        if let account = acceptedLibraryLogin {
            navidrome["username"] = account.username
            navidrome["password"] = account.password
        }
        defer { bridge["navidrome"] = navidrome }
        do {
            try await supervisor.ensureNavidrome(config: config)
            let client = NavidromeClient(baseURL: config.navidromeURL)
            if let account = Self.libraryAccount(navidrome) {
                _ = try await client.scan(account: account)
            } else {
                let account = try await client.createFirstAccount()
                navidrome["username"] = account.username
                navidrome["password"] = account.password
            }
            return nil
        } catch {
            return "The local library is not ready. \(error.localizedDescription)"
        }
    }

    func refreshLibrary(bridgeConfig: [String: Any]?) async {
        guard let bridgeConfig else { return }
        let navidrome = bridgeConfig["navidrome"] as? [String: Any] ?? [:]
        guard let account = Self.libraryAccount(navidrome) else {
            assign(\.libraryScan, nil)
            assign(\.libraryDown, false)
            assign(\.libraryError, "No Navidrome account set")
            return
        }
        do {
            let client = NavidromeClient(baseURL: navidrome["url"] as? String ?? config.navidromeURL)
            assign(\.libraryScan, try await client.scan(account: account))
            assign(\.libraryDown, false)
            assign(\.libraryError, "")
        } catch {
            assign(\.libraryScan, nil)
            assign(\.libraryDown, error is URLError)
            assign(\.libraryError, error is URLError ? "Navidrome is not running" : error.localizedDescription)
        }
    }

    private static func libraryAccount(_ navidrome: [String: Any]) -> NavidromeClient.Account? {
        let account = NavidromeClient.Account(
            username: navidrome["username"] as? String ?? "",
            password: navidrome["password"] as? String ?? ""
        )
        return account.isComplete ? account : nil
    }

    // MARK: Mixer

    func toggleRecording() async {
        defer { showMixerError() }
        if mixer.isRecording { return await mixer.stopRecording() }
        makeRecordingFolder()
        await mixer.record(folder: config.recordingFolder, name: RecordingSpace.fileName(title: config.lastRoomTitle))
    }

    /// Only the default one. Another one that is missing may be on a disk that is not connected.
    private func makeRecordingFolder() {
        guard config.recordingFolder == ConsoleConfig.defaultRecordingFolder else { return }
        try? FileManager.default.createDirectory(atPath: config.recordingFolder, withIntermediateDirectories: true)
    }

    func openRecordingFolder() {
        makeRecordingFolder()
        if !NSWorkspace.shared.open(URL(fileURLWithPath: config.recordingFolder, isDirectory: true)) {
            errorMessage = "The recordings folder is missing. Connect its disk, or choose another folder next to Record."
        }
    }

    func chooseRecordingFolder() {
        if let folder = FolderField.choose(from: config.recordingFolder) { setRecordingFolder(folder) }
    }

    func setRecordingFolder(_ folder: String) {
        config.recordingFolder = folder
        saveConfig()
    }

    /// Loads Spotify's player again, for music that stopped by itself. The song goes on from the same place.
    func reconnectSpotify() async {
        guard !reconnectingSpotify else { return }
        reconnectingSpotify = true
        errorMessage = ""
        statusMessage = "Reconnecting Spotify…"
        defer { reconnectingSpotify = false }
        do {
            _ = try await LocalClient.sendJSON(Self.bridge("/api/spotify/reconnect"), method: "POST")
            statusMessage = "Spotify reconnected"
        } catch {
            statusMessage = ""
            errorMessage = "Spotify did not reconnect: \(Self.bridgeError(error))"
        }
    }

    /// Bridge and the server answer a failure with JSON that holds one sentence.
    static func bridgeError(_ error: Error) -> String {
        guard case APIError.status(_, let body) = error,
              let answer = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any],
              let message = answer["error"] as? String
        else { return error.localizedDescription }
        return message
    }

    /// Go Live and Record are on every page, so what went wrong with them is too.
    func showMixerError() {
        guard !mixer.error.isEmpty else { return }
        errorMessage = mixer.error
        mixer.error = ""
    }

    // MARK: Crashes

    func restart(_ service: ManagedService) async {
        restartingEngine = service == .audioEngine || restartingEngine
        defer { if service == .audioEngine { restartingEngine = false } }
        guard restartLimits[service, default: RestartLimit()].allow() else {
            errorMessage = "\(service.title) keeps stopping. Its log is in ~/Library/Logs/ListeningRoomConsole."
            return
        }
        statusMessage = "\(service.title) stopped. Restarting…"
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        switch service {
        case .navidrome:
            do {
                try await supervisor.ensureNavidrome(config: config)
                statusMessage = "Navidrome restarted"
            } catch {
                errorMessage = error.localizedDescription
            }
        case .bridge:
            // Setup or another start may be running. It brings Bridge back itself.
            if !busy { await startServices() }
        case .audioEngine:
            do {
                try await supervisor.ensureAudioEngine(config: config)
                statusMessage = "Audio engine restarted"
                await resumeBroadcast()
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}
