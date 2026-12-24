import Foundation

/// How Settings maps to and from Bridge's JSON config.
/// Unknown keys in `base` are kept, so a newer Bridge does not lose settings this app has never heard of.
extension MacSettings {
    mutating func apply(bridge bridgeConfig: [String: Any]) {
        deviceIngressSecret = bridgeConfig["deviceIngressSecret"] as? String ?? ""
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
    }

    func bridgeBody(base: [String: Any]) -> [String: Any] {
        var body = base
        if !deviceIngressSecret.isEmpty { body["deviceIngressSecret"] = deviceIngressSecret }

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

func jsonInt(_ value: Any?) -> Int? {
    if let number = value as? Int { return number }
    if let number = value as? Double { return Int(number) }
    if let number = value as? NSNumber { return number.intValue }
    return nil
}

func unwrapBridgeConfig(_ json: [String: Any]) -> [String: Any] {
    if let config = json["config"] as? [String: Any] {
        return config
    }
    return json
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

    func ifEmpty(_ fallback: String) -> String {
        isEmpty ? fallback : self
    }
}
