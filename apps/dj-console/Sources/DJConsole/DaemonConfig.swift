import Foundation

/// How Settings maps to and from the JSON configs of local-remote and Bridge.
/// Unknown keys in `base` are kept, so a newer daemon does not lose settings this app has never heard of.
extension MacSettings {
    /// Where local-remote finds its Bridge child, relative to its own binary.
    static let bridgeDefaults = [
        "nodePath": "runtime/node",
        "daemonPath": "bridge-daemon/daemon.cjs",
        "childApiBase": "http://127.0.0.1:18766",
    ]

    mutating func apply(localRemote localConfig: [String: Any], defaultAPI: String) {
        deviceIngressSecret = localConfig["deviceIngressSecret"] as? String ?? ""
        roomId = localConfig["roomId"] as? String ?? ""
        httpListen = localConfig["httpListen"] as? String ?? "127.0.0.1:9876"
        platformApiBaseUrl = localConfig["platformApiBaseUrl"] as? String ?? defaultAPI
        let features = localConfig["features"] as? [String: Any] ?? [:]
        let osc = features["osc"] as? [String: Any] ?? [:]
        oscEnabled = osc["enabled"] as? Bool ?? false
        oscHost = osc["host"] as? String ?? "127.0.0.1"
        oscPort = jsonInt(osc["port"]) ?? 8090
        let soundboard = features["soundboard"] as? [String: Any] ?? [:]
        soundboardEnabled = soundboard["enabled"] as? Bool ?? false
        soundboardOscListenPort = jsonInt(soundboard["oscListenPort"]) ?? 8091
        let nowPlaying = features["nowPlaying"] as? [String: Any] ?? [:]
        nowPlayingEnabled = nowPlaying["enabled"] as? Bool ?? false
        nowPlayingFilePath = nowPlaying["nowPlayingFilePath"] as? String ?? ""
        let bridge = features["bridge"] as? [String: Any] ?? [:]
        bridgeEnabled = bridge["enabled"] as? Bool ?? false
        bridgeAutoConnect = bridge["autoConnect"] as? Bool ?? false
        if let duckCfg = features["ducking"] as? [String: Any] {
            apply(ducking: duckCfg)
        }
    }

    mutating func apply(bridge bridgeConfig: [String: Any]) {
        bridgeDefaultRoomId = bridgeConfig["defaultRoomId"] as? String ?? ""
        bridgeHttpListen = bridgeConfig["httpListen"] as? String ?? "127.0.0.1:18766"
        let services = bridgeConfig["services"] as? [String] ?? []
        serviceYoutube = services.contains("youtube")
        serviceLocal = services.contains("local")
        serviceTidal = services.contains("tidal")
        serviceSpotify = services.contains("spotify")
        let chrome = bridgeConfig["chrome"] as? [String: Any] ?? [:]
        chromeExecutablePath = chrome["executablePath"] as? String ?? chromeExecutablePath
        chromeUserDataDir = chrome["userDataDir"] as? String ?? ""
        chromeDebuggingPort = jsonInt(chrome["debuggingPort"]) ?? 9222
        let tidal = bridgeConfig["tidal"] as? [String: Any] ?? [:]
        tidalExecutablePath = tidal["executablePath"] as? String ?? tidalExecutablePath
        tidalDebuggingPort = jsonInt(tidal["debuggingPort"]) ?? 9223
        let navidrome = bridgeConfig["navidrome"] as? [String: Any] ?? [:]
        navidromeUrl = navidrome["url"] as? String ?? "http://127.0.0.1:4533"
        navidromeUsername = navidrome["username"] as? String ?? ""
        navidromePassword = navidrome["password"] as? String ?? ""
        navidromeMusicFolder = navidrome["musicFolder"] as? String ?? ""
        let mpv = bridgeConfig["mpv"] as? [String: Any] ?? [:]
        mpvPath = mpv["path"] as? String ?? "mpv"
        mpvSocketPath = mpv["socketPath"] as? String ?? ""
        bridgeNowPlayingPath = bridgeConfig["nowPlayingPath"] as? String ?? ""
        let tts = bridgeConfig["tts"] as? [String: Any] ?? [:]
        ttsAudioDevice = normalizeTtsDevice(tts["audioDevice"] as? String ?? "")
    }

    mutating func apply(ducking duckCfg: [String: Any]) {
        duckingDeviceName = duckCfg["deviceName"] as? String ?? "Ducking"
        duckingDeviceUid = duckCfg["deviceUid"] as? String ?? ""
        sidechainLeft = jsonInt(duckCfg["sidechainLeft"]) ?? 1
        sidechainRight = jsonInt(duckCfg["sidechainRight"]) ?? 2
        programmeLeft = jsonInt(duckCfg["programmeLeft"]) ?? 3
        programmeRight = jsonInt(duckCfg["programmeRight"]) ?? 4
        outputLeft = jsonInt(duckCfg["outputLeft"]) ?? 5
        outputRight = jsonInt(duckCfg["outputRight"]) ?? 6
        ratio = jsonDouble(duckCfg["ratio"], fallback: 100)
        attackMs = jsonDouble(duckCfg["attackMs"], fallback: 2.9)
        releaseMs = jsonDouble(duckCfg["releaseMs"], fallback: 1714)
        kneeDb = jsonDouble(duckCfg["kneeDb"], fallback: 6)
        makeupDb = jsonDouble(duckCfg["makeupDb"])
        sidechainHpfHz = jsonDouble(duckCfg["sidechainHpfHz"], fallback: 80)
    }

    func localRemoteBody(base: [String: Any], backend: AudioBackend) -> [String: Any] {
        var body = base
        body["deviceIngressSecret"] = deviceIngressSecret
        body["roomId"] = roomId.trimmed
        body["httpListen"] = httpListen.trimmed
        body["platformApiBaseUrl"] = platformApiBaseUrl.trimmed
        var features = body["features"] as? [String: Any] ?? [:]

        var osc = features["osc"] as? [String: Any] ?? [:]
        osc["enabled"] = oscEnabled
        osc["host"] = oscHost.trimmed.ifEmpty("127.0.0.1")
        osc["port"] = oscPort
        features["osc"] = osc

        var soundboard = features["soundboard"] as? [String: Any] ?? [:]
        soundboard["enabled"] = soundboardEnabled
        soundboard["oscListenPort"] = soundboardOscListenPort
        features["soundboard"] = soundboard

        var nowPlaying = features["nowPlaying"] as? [String: Any] ?? [:]
        nowPlaying["enabled"] = bridgeEnabled ? false : nowPlayingEnabled
        let nowPlayingPath = nowPlayingFilePath.trimmed
        if !nowPlayingPath.isEmpty {
            nowPlaying["nowPlayingFilePath"] = nowPlayingPath
        }
        features["nowPlaying"] = nowPlaying

        var bridge = features["bridge"] as? [String: Any] ?? [:]
        bridge["enabled"] = bridgeEnabled
        bridge["autoConnect"] = bridgeAutoConnect
        for (key, value) in Self.bridgeDefaults where (bridge[key] as? String ?? "").isEmpty {
            bridge[key] = value
        }
        features["bridge"] = bridge

        backend.configure(localRemoteFeatures: &features, settings: self)
        body["features"] = features
        return body
    }

    func bridgeBody(base: [String: Any], backend: AudioBackend) -> [String: Any] {
        var body = base
        let apiBase = platformApiBaseUrl.trimmed
        if !apiBase.isEmpty { body["apiBaseUrl"] = apiBase }
        if !deviceIngressSecret.isEmpty { body["deviceIngressSecret"] = deviceIngressSecret }
        body["httpListen"] = bridgeHttpListen.trimmed.ifEmpty("127.0.0.1:18766")
        setOptional(&body, "defaultRoomId", bridgeDefaultRoomId)

        var services: [String] = []
        if serviceSpotify { services.append("spotify") }
        if serviceTidal { services.append("tidal") }
        if serviceYoutube { services.append("youtube") }
        if serviceLocal { services.append("local") }
        body["services"] = services

        var chrome = body["chrome"] as? [String: Any] ?? [:]
        chrome["executablePath"] = chromeExecutablePath.trimmed
        setOptional(&chrome, "userDataDir", chromeUserDataDir)
        chrome["debuggingPort"] = chromeDebuggingPort
        body["chrome"] = chrome

        var tidal = body["tidal"] as? [String: Any] ?? [:]
        tidal["executablePath"] = tidalExecutablePath.trimmed
        tidal["debuggingPort"] = tidalDebuggingPort
        body["tidal"] = tidal

        var navidrome = body["navidrome"] as? [String: Any] ?? [:]
        navidrome["url"] = navidromeUrl.trimmed
        navidrome["username"] = navidromeUsername
        navidrome["password"] = navidromePassword
        setOptional(&navidrome, "musicFolder", navidromeMusicFolder)
        body["navidrome"] = navidrome

        var mpv = body["mpv"] as? [String: Any] ?? [:]
        mpv["path"] = mpvPath.trimmed.ifEmpty("mpv")
        setOptional(&mpv, "socketPath", mpvSocketPath)
        body["mpv"] = mpv

        backend.configure(bridge: &body, settings: self)
        setOptional(
            &body,
            "nowPlayingPath",
            bridgeNowPlayingPath.trimmed.ifEmpty(nowPlayingFilePath)
        )
        return body
    }

    /// Enable, bypass, and threshold are live controls on the Ducking page, so they stay as `base` has them.
    func duckingBody(base: [String: Any]) -> [String: Any] {
        var body = base
        body["deviceName"] = duckingDeviceName.trimmed.ifEmpty("Ducking")
        let uid = duckingDeviceUid.trimmed
        body["deviceUid"] = uid.isEmpty ? NSNull() : uid
        body["sidechainLeft"] = sidechainLeft
        body["sidechainRight"] = sidechainRight
        body["programmeLeft"] = programmeLeft
        body["programmeRight"] = programmeRight
        body["outputLeft"] = outputLeft
        body["outputRight"] = outputRight
        body["ratio"] = ratio
        body["attackMs"] = attackMs
        body["releaseMs"] = releaseMs
        body["kneeDb"] = kneeDb
        body["makeupDb"] = makeupDb
        body["sidechainHpfHz"] = sidechainHpfHz
        return body
    }

    func setOptional(_ body: inout [String: Any], _ key: String, _ value: String) {
        let value = value.trimmed
        if value.isEmpty {
            body.removeValue(forKey: key)
        } else {
            body[key] = value
        }
    }
}

func jsonDouble(_ value: Any?, fallback: Double = 0) -> Double {
    if let number = value as? Double { return number }
    if let number = value as? Int { return Double(number) }
    if let number = value as? NSNumber { return number.doubleValue }
    return fallback
}

func jsonInt(_ value: Any?) -> Int? {
    if let number = value as? Int { return number }
    if let number = value as? Double { return Int(number) }
    if let number = value as? NSNumber { return number.intValue }
    return nil
}

func normalizeBaseURL(_ url: String) -> String {
    var base = url.trimmed
    while base.hasSuffix("/") { base.removeLast() }
    return base
}

func unwrapBridgeConfig(_ json: [String: Any]) -> [String: Any] {
    if let config = json["config"] as? [String: Any] {
        return config
    }
    return json
}

func normalizeTtsDevice(_ raw: String) -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        .trimmingCharacters(in: CharacterSet(charactersIn: "'\""))
    return trimmed.lowercased() == "auto" ? "" : trimmed
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

    func ifEmpty(_ fallback: String) -> String {
        isEmpty ? fallback : self
    }
}
