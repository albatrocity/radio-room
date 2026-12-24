import Foundation
import SwiftUI

/// Loading and saving Bridge's config behind the Settings window.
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
        macSettings.loaded && !bridgeBaseline.isEqual(to: macSettings.bridgeBody(base: lastBridgeConfig))
    }

    func loadMacSettings() async {
        settingsMessage = ""
        settingsError = ""
        if let bridgeConfig = try? await bridgeConfig() {
            setLoadedBridgeConfig(bridgeConfig)
        } else {
            macSettings.loaded = false
        }
    }

    /// Setup and Start Services change Bridge too. Pick those changes up without losing edits in
    /// progress, so a later Save cannot put the old sources or library back.
    func syncSettings(with bridgeConfig: [String: Any]) {
        let edited = settingsDirty ? macSettings : nil
        setLoadedBridgeConfig(bridgeConfig)
        guard var edited else { return }
        edited.navidromeUrl = macSettings.navidromeUrl
        edited.navidromeUsername = macSettings.navidromeUsername
        edited.navidromePassword = macSettings.navidromePassword
        edited.navidromeMusicFolder = macSettings.navidromeMusicFolder
        edited.serviceSpotify = macSettings.serviceSpotify
        edited.serviceTidal = macSettings.serviceTidal
        edited.serviceYoutube = macSettings.serviceYoutube
        edited.serviceLocal = macSettings.serviceLocal
        macSettings = edited
    }

    func setLoadedBridgeConfig(_ bridgeConfig: [String: Any]) {
        lastBridgeConfig = bridgeConfig
        macSettings.apply(bridge: bridgeConfig)
        macSettings.loaded = true
        bridgeBaseline = macSettings.bridgeBody(base: bridgeConfig) as NSDictionary
        // Setup starts from what this Mac already plays, so attaching a room does not drop a source.
        if !busy && !sourcesEdited {
            sourceSpotify = macSettings.serviceSpotify
            sourceTidal = macSettings.serviceTidal
            sourceYoutube = macSettings.serviceYoutube
            sourceLocal = macSettings.serviceLocal
        }
    }

    func saveSettings() async {
        guard !settingsSaving, settingsDirty else { return }
        settingsSaving = true
        settingsMessage = ""
        settingsError = ""
        defer { settingsSaving = false }
        do {
            let musicFolder = macSettings.navidromeMusicFolder.trimmed
            // Start from what Bridge has now, because it saves its room and device token itself.
            let fresh = try await bridgeConfig()
            setLoadedBridgeConfig(try await saveBridgeConfig(macSettings.bridgeBody(base: fresh)))
            if !musicFolder.isEmpty {
                config.musicFolder = musicFolder
                saveConfig()
            }
            settingsMessage = "Saved. Restart Bridge to apply source or player changes."
            await refreshHealth()
        } catch {
            settingsError = error.localizedDescription
        }
    }

    func restartBridge() async {
        guard !busy else { return }
        busy = true
        settingsMessage = ""
        settingsError = ""
        defer { busy = false }
        do {
            try await supervisor.restartBridge(config: config)
            if !settingsDirty { await loadMacSettings() }
            settingsMessage = "Bridge restarted."
        } catch {
            settingsError = error.localizedDescription
        }
        await refreshHealth()
    }

    func disconnectBridge() async {
        do {
            _ = try await LocalClient.sendJSON(Self.bridge("/api/disconnect"), method: "POST")
            settingsMessage = "Disconnected."
            await refreshHealth()
        } catch {
            settingsError = error.localizedDescription
        }
    }
}
