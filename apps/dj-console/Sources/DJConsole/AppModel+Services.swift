import Foundation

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

    func report(_ warning: String?, success: String) {
        if let warning {
            errorMessage = warning
        } else {
            statusMessage = success
        }
    }

    /// Start what is down, point both daemons at the room, and link Bridge to it.
    /// Returns a warning when the room works but the local library does not.
    func bringUp(roomId: String?, sources: [String]?) async throws -> String? {
        if config.mode == .simple {
            try await supervisor.ensureAudioEngine(config: config)
        }
        try await supervisor.ensureLocalRemote(config: config)
        guard let roomId else { return nil }
        let localURL = URL(string: config.localRemoteURL + "/api/config")!
        let bridgeURL = URL(string: config.localRemoteURL + "/api/bridge/config")!

        let hadEdits = settingsDirty

        // local-remote passes its room and server to every Bridge it starts, so it has to change first.
        let localConfig = try await LocalClient.getJSON(localURL)
        guard Self.hasIngressSecret(localConfig) else {
            throw APIError.message(
                "This Mac has no ingress secret, so Bridge cannot reach the server. Enter it in Settings → Advanced. It is DEVICE_INGRESS_SECRET on the API."
            )
        }
        let pointed = Self.point(localConfig, at: roomId, apiBaseURL: config.apiBaseURL)
        let localChanged = !(localConfig as NSDictionary).isEqual(to: pointed)
        let bridgeWasUp = await bridgeAnswers()
        if localChanged {
            lastLocalConfig = try await LocalClient.sendJSON(localURL, method: "PUT", body: pointed)
        }
        try await waitForBridge()

        let before = unwrapBridgeConfig(try await LocalClient.getJSON(bridgeURL))
        var body = before
        body["defaultRoomId"] = roomId
        body["apiBaseUrl"] = config.apiBaseURL
        if let sources, !sources.isEmpty { body["services"] = sources }
        var warning: String?
        if (body["services"] as? [String] ?? []).contains("local") {
            warning = await prepareLibrary(&body)
        }
        let saved = unwrapBridgeConfig(try await LocalClient.sendJSON(bridgeURL, method: "PUT", body: body))
        if (body["services"] as? [String] ?? []).contains("local") {
            acceptedLibraryLogin = nil
            libraryLogin = .init(username: "", password: "")
        }
        // Compare with what was kept: an older Bridge drops keys it does not know, and that is not a change.
        let bridgeChanged = !(before as NSDictionary).isEqual(to: saved)
        if bridgeChanged || (localChanged && bridgeWasUp) {
            _ = try await LocalClient.sendJSON(
                URL(string: config.localRemoteURL + "/api/bridge/restart")!, method: "POST"
            )
            try await waitForBridge()
        }
        await syncSettings(local: pointed, bridge: saved, keepingEdits: hadEdits)
        try await linkBridge(roomId: roomId)
        return warning
    }

    /// Packs from before the ingress secret do not list the key, and do not need it.
    static func hasIngressSecret(_ localConfig: [String: Any]) -> Bool {
        (localConfig["deviceIngressSecret"] as? String)?.trimmed.isEmpty != true
    }

    /// The local-remote config with Bridge on and this room and server set.
    static func point(_ localConfig: [String: Any], at roomId: String, apiBaseURL: String) -> [String: Any] {
        var body = localConfig
        body["roomId"] = roomId
        if (body["platformApiBaseUrl"] as? String).map(normalizeBaseURL) != normalizeBaseURL(apiBaseURL) {
            body["platformApiBaseUrl"] = apiBaseURL
        }
        var features = body["features"] as? [String: Any] ?? [:]
        var bridge = features["bridge"] as? [String: Any] ?? [:]
        bridge["enabled"] = true
        for (key, value) in MacSettings.bridgeDefaults where (bridge[key] as? String ?? "").isEmpty {
            bridge[key] = value
        }
        features["bridge"] = bridge
        body["features"] = features
        return body
    }

    private func bridgeAnswers() async -> Bool {
        (try? await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/bridge/status")!)) != nil
    }

    private func waitForBridge() async throws {
        for _ in 0..<60 {
            if await bridgeAnswers() { return }
            try await Task.sleep(nanoseconds: 250_000_000)
        }
        let status = try? await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/status")!)
        let reason = (status?["bridge"] as? [String: Any])?["lastError"] as? String
        throw APIError.message("Bridge did not start" + (reason.map { ": \($0)" } ?? ""))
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
        let status = try? await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/bridge/status")!)
        if status?["connected"] as? Bool == true, status?["roomId"] as? String == roomId { return }
        _ = try? await LocalClient.sendJSON(
            URL(string: config.localRemoteURL + "/api/bridge/connect")!, method: "POST", body: ["roomId": roomId]
        )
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

    /// Bridge's login, from its file when local-remote is not running yet.
    private func savedLibraryAccount() async -> NavidromeClient.Account? {
        var bridge = (try? await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/bridge/config")!))
            .map(unwrapBridgeConfig)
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
            assign(\.libraryError, "No Navidrome account set")
            return
        }
        do {
            let client = NavidromeClient(baseURL: navidrome["url"] as? String ?? config.navidromeURL)
            assign(\.libraryScan, try await client.scan(account: account))
            assign(\.libraryError, "")
        } catch {
            assign(\.libraryScan, nil)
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

    // MARK: Audio mode

    /// Choose who mixes the show. The engine starts or stops at once, because a tapped player is only
    /// heard through it.
    func setMode(_ mode: RuntimeMode) async {
        guard !busy, mode != config.mode else { return }
        if mixer.isRecording || mixer.isOnAir || goingLive {
            errorMessage = "End the broadcast and the recording before changing who handles the audio."
            return
        }
        busy = true
        errorMessage = ""
        defer { busy = false }
        let previous = config.mode
        // Set first, so an engine that stops here is not taken for a crash and restarted.
        config.mode = mode
        do {
            if mode == .simple {
                try await supervisor.ensureAudioEngine(config: config)
            } else {
                try await supervisor.stop(.audioEngine)
            }
            saveConfig()
            if page == .mixer || page == .ducking { page = mode == .simple ? .mixer : .ducking }
        } catch {
            config.mode = previous
            errorMessage = error.localizedDescription
        }
        await refreshHealth()
    }

    /// Keep Bridge sending clips to whoever mixes the show. Checked on every poll, because Bridge can start
    /// or restart at any time. Returns the config Bridge has afterwards.
    func pointClips(_ bridgeConfig: [String: Any]?) async -> [String: Any]? {
        guard let bridgeConfig, BridgeClips.differ(bridgeConfig, from: backend.clipEngine) else { return bridgeConfig }
        // An older Bridge drops the setting, so do not send it on every poll.
        guard Date().timeIntervalSince(clipsPointedAt) > 30 || clipsPointedMode != config.mode else { return bridgeConfig }
        clipsPointedAt = Date()
        clipsPointedMode = config.mode
        let saved = try? await LocalClient.sendJSON(
            URL(string: config.localRemoteURL + "/api/bridge/config")!,
            method: "PUT",
            body: BridgeClips.body(bridgeConfig, engine: backend.clipEngine)
        )
        return saved.map(unwrapBridgeConfig) ?? bridgeConfig
    }

    /// Simple mode ducks in the engine, so local-remote must not look for the Loopback device. A pause runs
    /// out after a minute, so it is sent on every poll. The saved ducking settings do not change.
    private func sendDuckingPause(_ paused: Bool) async {
        _ = try? await LocalClient.sendJSON(
            URL(string: config.localRemoteURL + "/api/ducking/pause")!, method: "PUT", body: ["paused": paused]
        )
    }

    func pauseLoopbackDucking(_ status: [String: Any]) async {
        guard let paused = LoopbackDucking.pause(status: status, mode: config.mode) else { return }
        await sendDuckingPause(paused)
    }

    func startMixer() async {
        guard !busy else { return }
        busy = true
        errorMessage = ""
        defer { busy = false }
        do {
            try await supervisor.ensureAudioEngine(config: config)
            await mixer.refresh()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func toggleRecording() async {
        if mixer.isRecording { return await mixer.stopRecording() }
        let folder = config.recordingFolder
        if folder == ConsoleConfig.defaultRecordingFolder {
            try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        }
        await mixer.record(folder: folder, name: RecordingSpace.fileName(title: config.lastRoomTitle))
    }

    // MARK: Crashes

    func restart(_ service: ManagedService) async {
        // An engine left over from Simple mode is not needed in Advanced mode.
        if service == .audioEngine, config.mode != .simple { return }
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
        case .localRemote:
            await ProcessSupervisor.stopOrphanedBridge(pid: bridgePid)
            // Setup or another start may be running. It brings local-remote back itself.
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

    // MARK: Ducking

    func setDuckingEnabled(_ enabled: Bool) async {
        await updateDucking { $0["enabled"] = enabled }
    }

    func setDuckingBypass(_ bypass: Bool) async {
        await updateDucking { $0["bypass"] = bypass }
    }

    func setDuckingThreshold(_ thresholdDb: Double) async {
        ducking.thresholdDb = thresholdDb
        await updateDucking { $0["thresholdDb"] = thresholdDb }
    }

    private func updateDucking(_ mutate: (inout [String: Any]) -> Void) async {
        do {
            let saved = try await backend.updateDucking(config: config, mutate)
            ducking.enabled = saved["enabled"] as? Bool ?? ducking.enabled
            ducking.bypass = saved["bypass"] as? Bool ?? ducking.bypass
            ducking.thresholdDb = jsonDouble(saved["thresholdDb"], fallback: ducking.thresholdDb)
            await refreshHealth()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
