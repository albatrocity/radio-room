import Foundation

struct ConsoleConfig: Codable, Equatable {
    var apiBaseURL: String
    var webBaseURL: String
    var navidromeBinary: String
    var navidromeDataFolder: String
    var navidromeURL: String
    var musicFolder: String
    var lastRoomId: String
    var lastRoomTitle: String
    var platformUserId: String
    var platformUserName: String
    var showRoomView: Bool
    var recordingFolder: String
    /// Host and port of the Shoutcast station. Its password is in the Keychain.
    var stationAddress: String
    /// Spotify plays in the app's own player otherwise (ADR 0290).
    var spotifyInChrome = false

    static func `default`() -> ConsoleConfig {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return ConsoleConfig(
            apiBaseURL: "http://127.0.0.1:3000",
            webBaseURL: "http://127.0.0.1:8000",
            navidromeBinary: "",
            navidromeDataFolder: "\(home)/Music/navidrome-data",
            navidromeURL: "http://127.0.0.1:4533",
            musicFolder: "\(home)/Music/Music",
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
        case apiBaseURL, webBaseURL
        case navidromeBinary, navidromeDataFolder, navidromeURL, musicFolder
        case lastRoomId, lastRoomTitle, platformUserId, platformUserName
        case showRoomView, recordingFolder, stationAddress, spotifyInChrome
    }

    init(
        apiBaseURL: String,
        webBaseURL: String,
        navidromeBinary: String,
        navidromeDataFolder: String,
        navidromeURL: String,
        musicFolder: String,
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
        self.navidromeBinary = navidromeBinary
        self.navidromeDataFolder = navidromeDataFolder
        self.navidromeURL = navidromeURL
        self.musicFolder = musicFolder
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
        navidromeBinary = try container.decodeIfPresent(String.self, forKey: .navidromeBinary) ?? defaults.navidromeBinary
        navidromeDataFolder = try container.decodeIfPresent(String.self, forKey: .navidromeDataFolder) ?? defaults.navidromeDataFolder
        navidromeURL = try container.decodeIfPresent(String.self, forKey: .navidromeURL) ?? defaults.navidromeURL
        musicFolder = try container.decodeIfPresent(String.self, forKey: .musicFolder) ?? defaults.musicFolder
        lastRoomId = try container.decodeIfPresent(String.self, forKey: .lastRoomId) ?? defaults.lastRoomId
        lastRoomTitle = try container.decodeIfPresent(String.self, forKey: .lastRoomTitle) ?? defaults.lastRoomTitle
        platformUserId = try container.decodeIfPresent(String.self, forKey: .platformUserId) ?? defaults.platformUserId
        platformUserName = try container.decodeIfPresent(String.self, forKey: .platformUserName) ?? defaults.platformUserName
        showRoomView = try container.decodeIfPresent(Bool.self, forKey: .showRoomView) ?? false
        recordingFolder = try container.decodeIfPresent(String.self, forKey: .recordingFolder) ?? defaults.recordingFolder
        stationAddress = try container.decodeIfPresent(String.self, forKey: .stationAddress) ?? defaults.stationAddress
        spotifyInChrome = try container.decodeIfPresent(Bool.self, forKey: .spotifyInChrome) ?? false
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
    case stopped
    case notLinked
    case otherRoom
    case linked

    var title: String {
        switch self {
        case .stopped: return "Bridge is not running"
        case .notLinked: return "Not linked to a room"
        case .otherRoom: return "Linked to a different room"
        case .linked: return "Linked to this room"
        }
    }
}

/// Pages in the console sidebar. Each one covers a single job.
enum ConsolePage: String, CaseIterable, Identifiable {
    case mixer
    case soundboard
    case checks

    var id: String { rawValue }

    var title: String {
        switch self {
        case .mixer: return "Mixer"
        case .soundboard: return "Soundboard"
        case .checks: return "Checks"
        }
    }

    var symbol: String {
        switch self {
        case .mixer: return "slider.vertical.3"
        case .soundboard: return "square.grid.3x3.fill"
        case .checks: return "checklist"
        }
    }
}

enum SetupStep: Int, CaseIterable, Identifiable {
    case account
    case sources
    case audio
    case room

    var id: Int { rawValue }

    var title: String {
        switch self {
        case .account: return "Account"
        case .sources: return "Sources"
        case .audio: return "Audio"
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

struct NowPlayingStatus: Equatable {
    var title: String
    var artist: String
}

extension NowPlayingStatus {
    init(bridge: [String: Any]?) {
        let track = bridge?["nowPlaying"] as? [String: Any] ?? [:]
        self.init(title: track["title"] as? String ?? "", artist: track["artist"] as? String ?? "")
    }
}

/// The room's player and queue, as the server reports them (ADR 0292).
struct RoomPlayback: Equatable {
    /// Nil while the player cannot be read, such as while Bridge is off.
    var state: String?
    var canResume = false
    var autoAdvance = true
    var queued = 0
    var next = ""

    var isPlaying: Bool { state == "playing" }
    /// Play resumes the track, or starts the queue.
    var canToggle: Bool { state != nil && (isPlaying || canResume || queued > 0) }

    /// Nil for a room that does not control its own playback.
    init?(_ answer: [String: Any]) {
        guard answer["available"] as? Bool == true else { return nil }
        state = answer["state"] as? String
        canResume = answer["canResume"] as? Bool ?? false
        autoAdvance = answer["autoAdvance"] as? Bool ?? true
        queued = answer["queued"] as? Int ?? 0
        next = answer["next"] as? String ?? ""
    }
}

/// The part of Bridge's config that Settings edits.
struct MacSettings: Equatable {
    /// False until Bridge has answered, so blank fields are never saved over its real config.
    var loaded = false
    var deviceIngressSecret = ""
    var serviceYoutube = false
    var serviceLocal = true
    var serviceTidal = false
    var serviceSpotify = true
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
}
