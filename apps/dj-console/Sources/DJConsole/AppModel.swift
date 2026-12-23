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
    @Published var sourceYoutube = true
    @Published var sourceLocal = true
    @Published var roomPublic = true
    @Published var newRoomPublic = true
    @Published var confirmDeleteRoomId: String?
    @Published var shows: [ReadyShow] = []
    @Published var rooms: [CreatedRoom] = []
    @Published var health: [HealthItem] = []
    @Published var bridge = BridgeStatus(connected: false, standby: false, roomId: "", spotifyDeviceId: "", drivers: [])
    @Published var ducking = DuckingStatus(
        enabled: false,
        running: false,
        bypass: false,
        deviceName: "",
        lastError: "",
        gainReductionDb: 0,
        sidechainDb: 0,
        programmeDb: 0,
        thresholdDb: -31.5
    )
    @Published var localRemoteReachable = false
    @Published var bridgeReachable = false
    @Published var soundboard = SoundboardState(sets: [], selectedMirror: [], error: "")
    @Published var selectedSoundboardSet = -1
    @Published var duckingAvailable = false
    @Published var nowPlaying = NowPlayingStatus(title: "", artist: "")
    @Published var libraryScan: NavidromeClient.Scan?
    @Published var libraryError = ""
    /// Set when Setup has to ask for the Navidrome login, with what was typed there.
    @Published var libraryLoginNeeded: NavidromeClient.LoginNeeded?
    @Published var libraryLogin = NavidromeClient.Account(username: "", password: "")
    /// A typed login that Navidrome accepted, until Bridge has it.
    var acceptedLibraryLogin: NavidromeClient.Account?
    /// Nil when nothing this Mac plays needs mpv.
    @Published var mpvCheck: HealthItem?
    @Published var sources: [String] = []
    @Published var statusMessage = ""
    @Published var errorMessage = ""
    @Published var busy = false
    @Published var showWizard = true
    @Published var setupStep = SetupStep.account
    @Published var page = ConsolePage.show
    @Published var oauthURL: URL?
    @Published var spotifyLinked = false
    @Published var tidalLinked = false
    @Published var macSettings = MacSettings()
    @Published var settingsMessage = ""
    @Published var settingsError = ""
    @Published var settingsSaving = false
    var lastLocalConfig: [String: Any] = [:]
    var lastBridgeConfig: [String: Any] = [:]
    var sourcesEdited = false
    /// What Save would send right after a load. Comparing against it finds unsaved edits.
    var localBaseline: NSDictionary = [:]
    var bridgeBaseline: NSDictionary = [:]
    let supervisor = ProcessSupervisor()
    let socket = SocketIOClient()
    var api: APIClient
    let googleSignIn = GoogleSignInSession()
    var pollTask: Task<Void, Never>?
    var roomsPollTask: Task<Void, Never>?
    var oauthWatchTask: Task<Void, Never>?
    var oauthService: String?
    var oauthStartedLinked = false

    @Published var goingLive = false
    @Published var editingStation = false
    /// Why the station looks busy, while the co-host decides what to do about it.
    @Published var busyStation: String?
    /// On air, or meant to be. An engine that crashes is put back on air.
    var wantsBroadcast = false
    var broadcastTroubled = false
    var restartingEngine = false
    var passwords: PasswordStore = KeychainPasswords()

    var bridgePid: pid_t = 0
    var restartLimits: [ManagedService: RestartLimit] = [:]
    /// When Bridge was last told who plays its clips, and in which mode.
    var clipsPointedAt = Date.distantPast
    var clipsPointedMode: RuntimeMode?
    private let externalAudio = ExternalAudioBackend()
    private let builtInAudio = BuiltInAudioBackend()
    var backend: AudioBackend { config.mode == .simple ? builtInAudio : externalAudio }
    let mixer: MixerModel
    /// The built-in soundboard. `soundboard` is Farrago's.
    let board: BoardModel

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

    var roomURL: URL? {
        guard !config.lastRoomId.isEmpty else { return nil }
        return URL(string: config.webBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/rooms/" + config.lastRoomId)
    }

    /// The room Bridge should be playing for, and whether it is.
    var bridgeLink: BridgeLink {
        if !localRemoteReachable { return .servicesStopped }
        if !bridgeReachable { return .bridgeStopped }
        if !bridge.connected { return .notLinked }
        return bridge.roomId == config.lastRoomId ? .linked : .otherRoom
    }

    /// local-remote reconnects Bridge to its own saved room and server after a restart.
    var roomOutOfStep: Bool {
        guard localRemoteReachable, !lastLocalConfig.isEmpty, !config.lastRoomId.isEmpty else { return false }
        return lastLocalConfig["roomId"] as? String != config.lastRoomId
            || (lastLocalConfig["platformApiBaseUrl"] as? String).map(normalizeBaseURL) != normalizeBaseURL(config.apiBaseURL)
    }

    /// The default folder is made by the first recording, so measure its parent until then.
    var recordingSpace: TimeInterval? {
        let folder = config.recordingFolder
        return RecordingSpace.seconds(folder: folder)
            ?? (folder == ConsoleConfig.defaultRecordingFolder
                ? RecordingSpace.seconds(folder: (folder as NSString).deletingLastPathComponent) : nil)
    }

    var needsLink: Bool { bridgeLink != .linked || roomOutOfStep }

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
        if roomOutOfStep {
            items.append(HealthItem(
                id: "room",
                label: "Bridge restart",
                ok: false,
                detail: "Would rejoin a different room. Link Bridge again"
            ))
        }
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
        let base = config.localRemoteURL
        func get(_ path: String) async -> [String: Any]? {
            try? await LocalClient.getJSON(URL(string: base + path)!)
        }
        let status = await get("/api/status")
        assign(\.localRemoteReachable, status != nil)

        var ducking: Result<[String: Any], Error> = .failure(APIError.message("local-remote is not running"))
        if status != nil {
            do {
                ducking = .success(try await LocalClient.getJSON(URL(string: base + "/api/ducking/status")!))
            } catch {
                ducking = .failure(error)
            }
            if case .success(let status) = ducking { await pauseLoopbackDucking(status) }
            await refreshSoundboard()
        }
        // An engine that Advanced mode does not use would only fail to answer.
        if config.mode == .simple {
            await mixer.refresh()
            watchBroadcast(mixer.status?.broadcast)
        }
        let localConfig = status == nil ? nil : await get("/api/config")
        let bridgeConfig = status == nil ? nil : await get("/api/bridge/config")
        let snapshot = DaemonSnapshot(
            status: status,
            localConfig: localConfig,
            bridgeConfig: await pointClips(bridgeConfig.map(unwrapBridgeConfig)),
            ducking: ducking,
            soundboardHasTiles: soundboard.sets.contains { !$0.tiles.isEmpty },
            engine: config.mode == .simple ? mixer.status : nil,
            recordingSpace: recordingSpace
        )

        if let status {
            if let pid = jsonInt((status["bridge"] as? [String: Any])?["pid"]) { bridgePid = pid_t(pid) }
        }
        if let localConfig = snapshot.localConfig { lastLocalConfig = localConfig }

        let duckingStatus = backend.duckingStatus(snapshot)
        assign(\.duckingAvailable, duckingStatus != nil)
        if let duckingStatus { assign(\.ducking, duckingStatus) }

        let bridgeStatus = status == nil ? nil : await get("/api/bridge/status")
        assign(\.nowPlaying, NowPlayingStatus(localRemote: status, bridge: bridgeStatus))
        if let json = bridgeStatus {
            assign(\.bridgeReachable, true)
            assign(\.bridge, BridgeStatus(
                connected: json["connected"] as? Bool ?? false,
                standby: json["standby"] as? Bool ?? false,
                roomId: json["roomId"] as? String ?? "",
                spotifyDeviceId: json["spotifyDeviceId"] as? String ?? "",
                drivers: json["drivers"] as? [String] ?? []
            ))
            // Bridge plays Spotify through a web player, which it does not list as a driver.
            assign(\.sources, (bridge.spotifyDeviceId.isEmpty ? [] : ["spotify"]) + bridge.drivers.filter { $0 != "spotify" })
        } else {
            assign(\.bridgeReachable, false)
        }
        if let bridgeConfig = snapshot.bridgeConfig { assign(\.mpvCheck, MpvPlayer.check(bridgeConfig: bridgeConfig)) }
        if sources.contains("local") { await refreshLibrary(bridgeConfig: snapshot.bridgeConfig) }
        assign(\.health, await backend.health(config: config, snapshot: snapshot, supervisor: supervisor))

        // Services can start after the console does, so load each half once it answers.
        if (localRemoteReachable && !macSettings.localLoaded) || (bridgeReachable && !macSettings.bridgeLoaded) {
            if !settingsDirty { await loadMacSettings() }
        }
    }
}
