import Foundation
import SwiftUI

/// The state every window reads. What each area does lives in its own `AppModel+…` file.
@MainActor
final class AppModel: ObservableObject {
    @Published var config: ConsoleConfig
    @Published var user: PlatformUser?
    @Published var email = ""
    @Published var password = ""
    @Published var roomTitle = "Listening Room"
    @Published var selectedShowId = ""
    @Published var sourceSpotify = true
    @Published var sourceTidal = false
    @Published var sourceYoutube = false
    @Published var sourceLocal = true
    @Published var roomPublic = true
    @Published var newRoomPublic = true
    @Published var confirmDeleteRoomId: String?
    @Published var shows: [ReadyShow] = []
    @Published var rooms: [CreatedRoom] = []
    @Published var health: [HealthItem] = []
    @Published var bridge = BridgeStatus(connected: false, standby: false, roomId: "", spotifyDeviceId: "", drivers: [])
    @Published var bridgeReachable = false
    @Published var nowPlaying = NowPlayingStatus(title: "", artist: "")
    @Published var libraryScan: NavidromeClient.Scan?
    @Published var libraryError = ""
    /// Bridge plays the local library, and Navidrome does not answer.
    @Published var libraryDown = false
    /// Set when Setup has to ask for the Navidrome login, with what was typed there.
    @Published var libraryLoginNeeded: NavidromeClient.LoginNeeded?
    @Published var libraryLogin = NavidromeClient.Account(username: "", password: "")
    /// A typed login that Navidrome accepted, until Bridge has it.
    var acceptedLibraryLogin: NavidromeClient.Account?
    /// Nil until Bridge has said where its mpv is.
    @Published var mpvCheck: HealthItem?
    @Published var sources: [String] = []
    @Published var statusMessage = ""
    @Published var errorMessage = ""
    @Published var busy = false
    @Published var showWizard = true
    @Published var setupStep = SetupStep.account
    @Published var page = ConsolePage.mixer
    @Published var oauthURL: URL?
    @Published var spotifyLinked = false
    @Published var tidalLinked = false
    @Published var macSettings = MacSettings()
    @Published var settingsMessage = ""
    @Published var settingsError = ""
    @Published var settingsSaving = false
    var lastBridgeConfig: [String: Any] = [:]
    var sourcesEdited = false
    /// What Save would send right after a load. Comparing against it finds unsaved edits.
    var bridgeBaseline: NSDictionary = [:]
    let supervisor = ProcessSupervisor()
    let socket = SocketIOClient()
    var api: APIClient
    let googleSignIn = GoogleSignInSession()
    var pollTask: Task<Void, Never>?
    var roomsPollTask: Task<Void, Never>?
    var playbackPollTask: Task<Void, Never>?
    var oauthWatchTask: Task<Void, Never>?
    var oauthService: String?
    var oauthStartedLinked = false

    @Published var goingLive = false
    @Published var playback: RoomPlayback?
    /// Which source the music comes from, by its name in Bridge.
    @Published var playingSource: String?
    @Published var controllingPlayback = false
    @Published var reconnectingSpotify = false
    @Published var editingStation = false
    /// Why the station looks busy, while the co-host decides what to do about it.
    @Published var busyStation: String?
    /// On air, or meant to be. An engine that crashes is put back on air.
    var wantsBroadcast = false
    var broadcastTroubled = false
    var restartingEngine = false
    /// How often playback was controlled from here, to tell an old answer from a new one.
    var playbackChanges = 0
    var passwords: PasswordStore = KeychainPasswords()

    var restartLimits: [ManagedService: RestartLimit] = [:]
    let mixer: MixerModel
    let board: BoardModel
    let soundCheck = SoundCheck()

    init() {
        let config = ConfigStore.load()
        self.config = config
        let engine = EngineClient(baseURL: config.audioEngineURL)
        self.mixer = MixerModel(client: engine)
        self.board = BoardModel(client: engine)
        self.api = APIClient(
            apiBaseURL: URL(string: config.apiBaseURL) ?? URL(string: "http://127.0.0.1:3000")!,
            webBaseURL: URL(string: config.webBaseURL) ?? URL(string: "http://127.0.0.1:8000")!
        )
        self.showWizard = config.lastRoomId.isEmpty
        supervisor.onCrash = { [weak self] service in
            Task { await self?.restart(service) }
        }
        supervisor.adoptRunning()
        startPolling()
        startPlaybackPolling()
        startRoomsPolling()
        Task { await restoreSession() }
    }

    var selectedSources: [String] {
        var sources: [String] = []
        if sourceSpotify { sources.append("spotify") }
        if sourceTidal { sources.append("tidal") }
        if sourceYoutube { sources.append("youtube") }
        if sourceLocal { sources.append("local") }
        return sources
    }

    /// Asks the setting, because `sources` leaves Spotify out while its player is missing.
    var canReconnectSpotify: Bool {
        macSettings.serviceSpotify && bridgeLink == .linked && !reconnectingSpotify
    }

    var roomURL: URL? {
        guard !config.lastRoomId.isEmpty else { return nil }
        return URL(string: config.webBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/rooms/" + config.lastRoomId)
    }

    /// The room Bridge should be playing for, and whether it is.
    var bridgeLink: BridgeLink {
        if !bridgeReachable { return .stopped }
        if !bridge.connected { return .notLinked }
        return bridge.roomId == config.lastRoomId ? .linked : .otherRoom
    }

    /// The default folder is made by the first recording, so measure its parent until then.
    var recordingSpace: TimeInterval? {
        let folder = config.recordingFolder
        return RecordingSpace.seconds(folder: folder)
            ?? (folder == ConsoleConfig.defaultRecordingFolder
                ? RecordingSpace.seconds(folder: (folder as NSString).deletingLastPathComponent) : nil)
    }

    private var libraryCheck: HealthItem {
        let item = { (ok: Bool, detail: String) in
            HealthItem(id: "library", label: "Local library", ok: ok, detail: detail)
        }
        if !libraryError.isEmpty { return item(false, libraryError) }
        guard let scan = libraryScan else { return item(true, "Checking…") }
        let songs = scan.count.formatted() + (scan.count == 1 ? " song" : " songs")
        if scan.scanning { return item(true, "Scanning, \(songs) so far") }
        return item(scan.count > 0, scan.count > 0 ? songs : "No songs found in the music folder")
    }

    /// Everything that has to be true before a show, in the order it should be fixed.
    var checks: [HealthItem] {
        var items = [
            HealthItem(id: "bridge", label: "Media Bridge", ok: bridgeLink == .linked, detail: bridgeLink.title),
        ]
        if sources.contains("local") {
            items.append(libraryCheck)
        }
        if let mpvCheck { items.append(mpvCheck) }
        return items + health
    }

    var failingChecks: [HealthItem] {
        checks.filter { !$0.ok }
    }

    func openSetup(_ step: SetupStep) {
        setupStep = user == nil ? .account : step
        showWizard = true
        Task { await refreshLists() }
    }

    func saveConfig() {
        ConfigStore.save(config)
        api.apiBaseURL = URL(string: config.apiBaseURL) ?? api.apiBaseURL
        api.webBaseURL = URL(string: config.webBaseURL) ?? api.webBaseURL
    }

    func startPolling() {
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refreshHealth()
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    /// Apart from the other checks, because the server may be far away.
    func startPlaybackPolling() {
        playbackPollTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refreshPlayback()
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    func startRoomsPolling() {
        roomsPollTask = Task { [weak self] in
            while !Task.isCancelled {
                if let self, self.showWizard, self.user != nil {
                    await self.refreshLists()
                }
                try? await Task.sleep(nanoseconds: 3_000_000_000)
            }
        }
    }

    /// Publish only real changes. The poll runs every two seconds and would otherwise redraw every view.
    func assign<Value: Equatable>(_ path: ReferenceWritableKeyPath<AppModel, Value>, _ value: Value) {
        if self[keyPath: path] != value { self[keyPath: path] = value }
    }

    func refreshHealth() async {
        await mixer.refresh()
        watchBroadcast(mixer.status?.broadcast)

        let status = try? await LocalClient.getJSON(Self.bridge("/api/status"))
        let bridgeConfig = status == nil ? nil : try? await bridgeConfig()
        assign(\.bridgeReachable, status != nil)
        assign(\.nowPlaying, NowPlayingStatus(bridge: status))
        assign(\.playingSource, nowPlaying.title.isEmpty ? nil : status?["playingSource"] as? String)
        if let status {
            assign(\.bridge, BridgeStatus(
                connected: status["connected"] as? Bool ?? false,
                standby: status["standby"] as? Bool ?? false,
                roomId: status["roomId"] as? String ?? "",
                spotifyDeviceId: status["spotifyDeviceId"] as? String ?? "",
                drivers: status["drivers"] as? [String] ?? []
            ))
            // Bridge plays Spotify through a web player, which it does not list as a driver.
            assign(\.sources, (bridge.spotifyDeviceId.isEmpty ? [] : ["spotify"]) + bridge.drivers.filter { $0 != "spotify" })
        }
        if let bridgeConfig { assign(\.mpvCheck, MpvPlayer.check(bridgeConfig: bridgeConfig)) }
        if sources.contains("local") {
            await refreshLibrary(bridgeConfig: bridgeConfig)
        } else {
            assign(\.libraryDown, false)
        }
        assign(\.health, AudioHealth.items(
            engine: mixer.status, recordingSpace: recordingSpace, bridgeConfig: bridgeConfig
        ))

        // Bridge can start after the console does, so load its settings once it answers.
        if bridgeReachable, !macSettings.loaded { await loadMacSettings() }
    }

    nonisolated static func bridge(_ path: String) -> URL { URL(string: ConsoleConfig.bridgeURL + path)! }

    func bridgeConfig() async throws -> [String: Any] {
        unwrapBridgeConfig(try await LocalClient.getJSON(Self.bridge("/api/config")))
    }

    /// Returns the config Bridge kept.
    func saveBridgeConfig(_ body: [String: Any]) async throws -> [String: Any] {
        unwrapBridgeConfig(try await LocalClient.sendJSON(Self.bridge("/api/config"), method: "PUT", body: body))
    }
}
