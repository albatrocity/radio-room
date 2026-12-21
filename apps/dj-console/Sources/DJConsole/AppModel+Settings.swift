import Foundation
import SwiftUI

/// Loading and saving the two daemon configs behind the Settings window.
extension AppModel {
    /// Setup's source toggles. An edit there wins over a config that loads later.
    func sourceBinding(_ path: ReferenceWritableKeyPath<AppModel, Bool>) -> Binding<Bool> {
        Binding(
            get: { self[keyPath: path] },
            set: { value in
                self.sourcesEdited = true
                self[keyPath: path] = value
            }
        )
    }

    var settingsDirty: Bool {
        localSettingsDirty || bridgeSettingsDirty
    }

    var localSettingsDirty: Bool {
        guard macSettings.localLoaded else { return false }
        return !localBaseline.isEqual(to: macSettings.localRemoteBody(base: lastLocalConfig, backend: backend))
    }

    var bridgeSettingsDirty: Bool {
        macSettings.bridgeLoaded && !bridgeBaseline.isEqual(to: macSettings.bridgeBody(base: lastBridgeConfig, backend: backend))
    }

    func loadMacSettings() async {
        settingsMessage = ""
        settingsError = ""
        if let localConfig = try? await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/config")!) {
            setLoadedLocalConfig(localConfig)
        } else {
            macSettings.localLoaded = false
        }
        if let bridgeJSON = try? await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/bridge/config")!) {
            setLoadedBridgeConfig(unwrapBridgeConfig(bridgeJSON))
            await refreshAudioDevices()
        } else {
            macSettings.bridgeLoaded = false
        }
    }

    /// Setup and Start Services change the daemons too. Pick those changes up without losing edits in
    /// progress, so a later Save cannot put the old room or server back.
    func syncSettings(local: [String: Any], bridge: [String: Any], keepingEdits: Bool) async {
        guard keepingEdits else { return await loadMacSettings() }
        let edited = macSettings
        var fresh = MacSettings()
        fresh.apply(localRemote: local, defaultAPI: config.apiBaseURL)
        fresh.apply(bridge: bridge)
        setLoadedLocalConfig(local)
        setLoadedBridgeConfig(bridge)
        macSettings = edited
        macSettings.roomId = fresh.roomId
        macSettings.platformApiBaseUrl = fresh.platformApiBaseUrl
        macSettings.bridgeEnabled = fresh.bridgeEnabled
        macSettings.bridgeDefaultRoomId = fresh.bridgeDefaultRoomId
        macSettings.navidromeUrl = fresh.navidromeUrl
        macSettings.navidromeUsername = fresh.navidromeUsername
        macSettings.navidromePassword = fresh.navidromePassword
        macSettings.navidromeMusicFolder = fresh.navidromeMusicFolder
        macSettings.serviceSpotify = fresh.serviceSpotify
        macSettings.serviceTidal = fresh.serviceTidal
        macSettings.serviceYoutube = fresh.serviceYoutube
        macSettings.serviceLocal = fresh.serviceLocal
        macSettings.localLoaded = true
        macSettings.bridgeLoaded = true
    }

    func setLoadedLocalConfig(_ localConfig: [String: Any]) {
        lastLocalConfig = localConfig
        macSettings.apply(localRemote: localConfig, defaultAPI: config.apiBaseURL)
        macSettings.localLoaded = true
        localBaseline = macSettings.localRemoteBody(base: localConfig, backend: backend) as NSDictionary
    }

    func setLoadedBridgeConfig(_ bridgeConfig: [String: Any]) {
        lastBridgeConfig = bridgeConfig
        macSettings.apply(bridge: bridgeConfig)
        macSettings.bridgeLoaded = true
        bridgeBaseline = macSettings.bridgeBody(base: bridgeConfig, backend: backend) as NSDictionary
        // Setup starts from what this Mac already plays, so attaching a room does not drop a source.
        if !busy && !sourcesEdited {
            sourceSpotify = macSettings.serviceSpotify
            sourceTidal = macSettings.serviceTidal
            sourceYoutube = macSettings.serviceYoutube
            sourceLocal = macSettings.serviceLocal
        }
    }

    /// Save whichever daemon has edits. A daemon that never loaded is skipped, so blank fields cannot
    /// replace its real config.
    func saveSettings() async {
        guard !settingsSaving else { return }
        settingsSaving = true
        settingsMessage = ""
        settingsError = ""
        defer { settingsSaving = false }
        let saveBridge = bridgeSettingsDirty
        let saveLocal = localSettingsDirty
        do {
            // Bridge goes first: saving local-remote can stop the Bridge child that answers this call.
            if saveBridge {
                let url = URL(string: config.localRemoteURL + "/api/bridge/config")!
                let fresh = unwrapBridgeConfig(try await LocalClient.getJSON(url))
                let ttsDevice = normalizeTtsDevice(macSettings.ttsAudioDevice)
                let musicFolder = macSettings.navidromeMusicFolder.trimmed
                let saved = unwrapBridgeConfig(
                    try await LocalClient.sendJSON(url, method: "PUT", body: macSettings.bridgeBody(base: fresh, backend: backend))
                )
                setLoadedBridgeConfig(saved)
                if !musicFolder.isEmpty {
                    config.musicFolder = musicFolder
                    saveConfig()
                }
                if saved["tts"] == nil && !ttsDevice.isEmpty {
                    settingsError = "This Bridge build does not keep the speech output device. Update the DJ Mac pack."
                }
            }
            if saveLocal {
                let url = URL(string: config.localRemoteURL + "/api/config")!
                let fresh = try await LocalClient.getJSON(url)
                let saved = try await LocalClient.sendJSON(url, method: "PUT", body: macSettings.localRemoteBody(base: fresh, backend: backend))
                setLoadedLocalConfig(saved)
            }
            if settingsError.isEmpty {
                settingsMessage = saveBridge ? "Saved. Restart Bridge to apply source or player changes." : "Saved."
            }
            await refreshHealth()
        } catch {
            settingsError = error.localizedDescription
        }
    }

    func testOsc() async {
        settingsMessage = ""
        settingsError = ""
        do {
            let address = "/ping"
            let body: [String: Any] = [
                "host": macSettings.oscHost.trimmed,
                "port": macSettings.oscPort,
                "address": address,
                "waitForReply": false,
            ]
            let result = try await LocalClient.sendJSON(
                URL(string: config.localRemoteURL + "/api/osc-test")!,
                method: "POST",
                body: body
            )
            if (result["ok"] as? Bool) == false {
                throw APIError.message((result["error"] as? String) ?? "OSC test failed")
            }
            let bytes = jsonInt((result["outcome"] as? [String: Any])?["bytesSent"]) ?? jsonInt(result["bytesSent"]) ?? 0
            settingsMessage = "Sent \(address) (\(bytes) bytes). Checks shows whether Farrago answered."
        } catch {
            settingsError = error.localizedDescription
        }
    }

    func refreshAudioDevices() async {
        do {
            let json = try await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/bridge/audio-devices")!)
            let devices = (json["devices"] as? [[String: Any]] ?? []).compactMap { item -> AudioDeviceOption? in
                guard let id = item["id"] as? String, !id.isEmpty else { return nil }
                let label = (item["label"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? id
                return AudioDeviceOption(id: id, label: label == id ? id : "\(id) — \(label)")
            }
            macSettings.audioDevices = devices
            macSettings.audioDevicesError = devices.isEmpty ? "No audio devices listed." : ""
        } catch {
            macSettings.audioDevices = []
            macSettings.audioDevicesError = "This Bridge build cannot list audio devices. Type an mpv device name, or update the pack."
        }
    }

    func restartBridge() async {
        do {
            _ = try await LocalClient.sendJSON(URL(string: config.localRemoteURL + "/api/bridge/restart")!, method: "POST")
            try? await Task.sleep(nanoseconds: 800_000_000)
            if !settingsDirty { await loadMacSettings() }
            settingsMessage = "Bridge restarted."
            await refreshHealth()
        } catch {
            settingsError = error.localizedDescription
        }
    }

    func disconnectBridge() async {
        do {
            _ = try await LocalClient.sendJSON(URL(string: config.localRemoteURL + "/api/bridge/disconnect")!, method: "POST")
            settingsMessage = "Disconnected."
            await refreshHealth()
        } catch {
            settingsError = error.localizedDescription
        }
    }
}
