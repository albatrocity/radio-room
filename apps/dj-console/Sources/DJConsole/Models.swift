import Foundation

enum RuntimeMode: String, Codable, CaseIterable, Identifiable {
    case advanced
    case simple

    var id: String { rawValue }

    var title: String {
        switch self {
        case .advanced: return "Audio Hijack and Loopback"
        case .simple: return "This app (preview)"
        }
    }
}

struct ConsoleConfig: Codable, Equatable {
    var apiBaseURL: String
    var webBaseURL: String
    var localRemoteURL: String
    var localRemoteBinary: String
    var navidromeBinary: String
    var navidromeDataFolder: String
    var navidromeURL: String
    var musicFolder: String
    var mode: RuntimeMode
    var lastRoomId: String
    var lastRoomTitle: String
    var platformUserId: String
    var platformUserName: String
    var showRoomView: Bool
    var recordingFolder: String
    /// Host and port of the Shoutcast station. Its password is in the Keychain.
    var stationAddress: String

    static func `default`() -> ConsoleConfig {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return ConsoleConfig(
            apiBaseURL: "http://127.0.0.1:3000",
            webBaseURL: "http://127.0.0.1:8000",
            localRemoteURL: "http://127.0.0.1:9876",
            localRemoteBinary: "",
            navidromeBinary: "",
            navidromeDataFolder: "\(home)/Music/navidrome-data",
            navidromeURL: "http://127.0.0.1:4533",
            musicFolder: "\(home)/Music/Music",
            mode: .advanced,
            lastRoomId: "",
            lastRoomTitle: "",
            platformUserId: "",
            platformUserName: "",
            showRoomView: false,
            recordingFolder: defaultRecordingFolder,
            stationAddress: ""
        )
    }

    static let defaultRecordingFolder =
        FileManager.default.homeDirectoryForCurrentUser.path + "/Music/Listening Room"

    enum CodingKeys: String, CodingKey {
        case apiBaseURL, webBaseURL, localRemoteURL, localRemoteBinary
        case navidromeBinary, navidromeDataFolder, navidromeURL, musicFolder, mode
        case lastRoomId, lastRoomTitle, platformUserId, platformUserName
        case showRoomView, recordingFolder, stationAddress
    }

    init(
        apiBaseURL: String,
        webBaseURL: String,
        localRemoteURL: String,
        localRemoteBinary: String,
        navidromeBinary: String,
        navidromeDataFolder: String,
        navidromeURL: String,
        musicFolder: String,
        mode: RuntimeMode,
        lastRoomId: String,
        lastRoomTitle: String,
        platformUserId: String,
        platformUserName: String,
        showRoomView: Bool,
        recordingFolder: String,
        stationAddress: String
    ) {
        self.apiBaseURL = apiBaseURL
        self.webBaseURL = webBaseURL
        self.localRemoteURL = localRemoteURL
        self.localRemoteBinary = localRemoteBinary
        self.navidromeBinary = navidromeBinary
        self.navidromeDataFolder = navidromeDataFolder
        self.navidromeURL = navidromeURL
        self.musicFolder = musicFolder
        self.mode = mode
        self.lastRoomId = lastRoomId
        self.lastRoomTitle = lastRoomTitle
        self.platformUserId = platformUserId
        self.platformUserName = platformUserName
        self.showRoomView = showRoomView
        self.recordingFolder = recordingFolder
        self.stationAddress = stationAddress
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let defaults = ConsoleConfig.default()
        apiBaseURL = try container.decodeIfPresent(String.self, forKey: .apiBaseURL) ?? defaults.apiBaseURL
        webBaseURL = try container.decodeIfPresent(String.self, forKey: .webBaseURL) ?? defaults.webBaseURL
        localRemoteURL = try container.decodeIfPresent(String.self, forKey: .localRemoteURL) ?? defaults.localRemoteURL
        localRemoteBinary = try container.decodeIfPresent(String.self, forKey: .localRemoteBinary) ?? defaults.localRemoteBinary
        navidromeBinary = try container.decodeIfPresent(String.self, forKey: .navidromeBinary) ?? defaults.navidromeBinary
        navidromeDataFolder = try container.decodeIfPresent(String.self, forKey: .navidromeDataFolder) ?? defaults.navidromeDataFolder
        navidromeURL = try container.decodeIfPresent(String.self, forKey: .navidromeURL) ?? defaults.navidromeURL
        musicFolder = try container.decodeIfPresent(String.self, forKey: .musicFolder) ?? defaults.musicFolder
        mode = try container.decodeIfPresent(RuntimeMode.self, forKey: .mode) ?? defaults.mode
        lastRoomId = try container.decodeIfPresent(String.self, forKey: .lastRoomId) ?? defaults.lastRoomId
        lastRoomTitle = try container.decodeIfPresent(String.self, forKey: .lastRoomTitle) ?? defaults.lastRoomTitle
        platformUserId = try container.decodeIfPresent(String.self, forKey: .platformUserId) ?? defaults.platformUserId
        platformUserName = try container.decodeIfPresent(String.self, forKey: .platformUserName) ?? defaults.platformUserName
        showRoomView = try container.decodeIfPresent(Bool.self, forKey: .showRoomView) ?? false
        recordingFolder = try container.decodeIfPresent(String.self, forKey: .recordingFolder) ?? defaults.recordingFolder
        stationAddress = try container.decodeIfPresent(String.self, forKey: .stationAddress) ?? defaults.stationAddress
    }
}

struct PlatformUser: Equatable {
    var id: String
    var name: String
    var email: String
    var role: String
}

struct CreatedRoom: Equatable, Identifiable {
    var id: String
    var title: String
    var creator: String
    var isPublic: Bool
}

struct ReadyShow: Identifiable, Equatable {
    var id: String
    var title: String
}

struct HealthItem: Identifiable, Equatable {
    var id: String
    var label: String
    var ok: Bool
    var detail: String
}

struct BridgeStatus: Equatable {
    var connected: Bool
    var standby: Bool
    var roomId: String
    var spotifyDeviceId: String
    var drivers: [String]
}

enum BridgeLink: Equatable {
    case servicesStopped
    case bridgeStopped
    case notLinked
    case otherRoom
    case linked

    var title: String {
        switch self {
        case .servicesStopped: return "local-remote is not running"
        case .bridgeStopped: return "Bridge is not running"
        case .notLinked: return "Not linked to a room"
        case .otherRoom: return "Linked to a different room"
        case .linked: return "Linked to this room"
        }
    }
}

/// Pages in the console sidebar. Each one covers a single job.
enum ConsolePage: String, Identifiable {
    case show
    case soundboard
    case mixer
    case ducking
    case checks

    /// Ducking belongs to Loopback and the mixer to the app's own engine, so each mode has one of them.
    static func pages(for mode: RuntimeMode) -> [ConsolePage] {
        [.show, .soundboard, mode == .simple ? .mixer : .ducking, .checks]
    }

    var id: String { rawValue }

    var title: String {
        switch self {
        case .show: return "Show"
        case .soundboard: return "Soundboard"
        case .mixer: return "Mixer"
        case .ducking: return "Ducking"
        case .checks: return "Checks"
        }
    }

    var symbol: String {
        switch self {
        case .show: return "dot.radiowaves.left.and.right"
        case .soundboard: return "square.grid.3x3.fill"
        case .mixer: return "slider.vertical.3"
        case .ducking: return "waveform.path"
        case .checks: return "checklist"
        }
    }
}

enum SetupStep: Int, CaseIterable, Identifiable {
    case account
    case sources
    case room

    var id: Int { rawValue }

    var title: String {
        switch self {
        case .account: return "Account"
        case .sources: return "Sources"
        case .room: return "Room"
        }
    }
}

enum ServerPreset: String, CaseIterable, Identifiable {
    case production
    case local
    case custom

    var id: String { rawValue }

    var title: String {
        switch self {
        case .production: return "listeningroom.club"
        case .local: return "This Mac (development)"
        case .custom: return "Custom"
        }
    }

    var urls: (api: String, web: String)? {
        switch self {
        case .production: return ("https://api.listeningroom.club", "https://www.listeningroom.club")
        case .local: return ("http://127.0.0.1:3000", "http://127.0.0.1:8000")
        case .custom: return nil
        }
    }

    static func matching(api: String, web: String) -> ServerPreset {
        allCases.first { $0.urls?.api == api && $0.urls?.web == web } ?? .custom
    }
}

struct DuckingStatus: Equatable {
    var enabled: Bool
    var running: Bool
    var bypass: Bool
    var deviceName: String
    var lastError: String
    var gainReductionDb: Double
    var sidechainDb: Double
    var programmeDb: Double
    var thresholdDb: Double
}

struct SoundboardTile: Identifiable, Equatable {
    var id: String { "\(setIndex ?? -1)-\(x)-\(y)" }
    var setIndex: Int?
    var x: Int
    var y: Int
    var title: String
    var colorHex: String
    var playing: Bool
}

struct SoundboardSet: Identifiable, Equatable {
    var id: Int { setIndex }
    var setIndex: Int
    var tiles: [SoundboardTile]
}

struct SoundboardState: Equatable {
    var sets: [SoundboardSet]
    var selectedMirror: [SoundboardTile]
    var error: String
}

struct NowPlayingStatus: Equatable {
    var title: String
    var artist: String
}

extension NowPlayingStatus {
    /// Bridge owns Now Playing while it runs, and local-remote's own watcher is off then.
    init(localRemote: [String: Any]?, bridge: [String: Any]?) {
        let track = (bridge?["nowPlaying"] as? [String: Any]) ?? (localRemote?["now_playing"] as? [String: Any]) ?? [:]
        self.init(title: track["title"] as? String ?? "", artist: track["artist"] as? String ?? "")
    }
}

struct AudioDeviceOption: Identifiable, Equatable {
    var id: String
    var label: String
}

struct MacSettings: Equatable {
    var localLoaded = false
    var bridgeLoaded = false
    var deviceIngressSecret = ""
    var roomId = ""
    var httpListen = "127.0.0.1:9876"
    var platformApiBaseUrl = "http://127.0.0.1:3000"
    var oscEnabled = false
    var oscHost = "127.0.0.1"
    var oscPort = 8090
    var soundboardEnabled = false
    var soundboardOscListenPort = 8091
    var nowPlayingEnabled = false
    var nowPlayingFilePath = ""
    var duckingDeviceName = "Ducking"
    var duckingDeviceUid = ""
    var sidechainLeft = 1
    var sidechainRight = 2
    var programmeLeft = 3
    var programmeRight = 4
    var outputLeft = 5
    var outputRight = 6
    var ratio = 100.0
    var attackMs = 2.9
    var releaseMs = 1714.0
    var kneeDb = 6.0
    var makeupDb = 0.0
    var sidechainHpfHz = 80.0
    var bridgeEnabled = false
    var bridgeAutoConnect = false
    var bridgeDefaultRoomId = ""
    var bridgeHttpListen = "127.0.0.1:18766"
    var serviceYoutube = true
    var serviceLocal = true
    var serviceTidal = false
    var serviceSpotify = false
    var chromeExecutablePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    var chromeUserDataDir = ""
    var chromeDebuggingPort = 9222
    var tidalExecutablePath = "/Applications/TIDAL.app/Contents/MacOS/TIDAL"
    var tidalDebuggingPort = 9223
    var navidromeUrl = "http://127.0.0.1:4533"
    var navidromeUsername = ""
    var navidromePassword = ""
    var navidromeMusicFolder = ""
    var mpvPath = "mpv"
    var mpvSocketPath = ""
    var bridgeNowPlayingPath = ""
    var ttsAudioDevice = ""
    var audioDevices: [AudioDeviceOption] = []
    var audioDevicesError = ""
}
