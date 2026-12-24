import SwiftUI

/// The Settings window (⌘,). Broadcast saves at once. The other tabs edit Bridge's config, with one Save for them all.
struct MacSettingsView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        TabView {
            BroadcastSettings(mixer: model.mixer).tabItem { Label("Broadcast", systemImage: "dot.radiowaves.left.and.right") }
            BridgeSettings().tabItem { Label("Bridge", systemImage: "point.3.connected.trianglepath.dotted") }
            LibrarySettings().tabItem { Label("Library", systemImage: "music.note.house") }
            AdvancedSettings().tabItem { Label("Advanced", systemImage: "gearshape.2") }
        }
        .frame(width: 640, height: 600)
    }
}

/// Where the show goes: on air, and into a file.
private struct BroadcastSettings: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    @State private var editingStation = false

    var body: some View {
        Form {
            Section("Station") { station }
            Section("Recording") { recording }
            if let status = mixer.status, let chosen = status.send {
                Section {
                    DevicePicker(title: "Also send the mix to", chosen: chosen, devices: mixer.sendDevices, none: "None", choose: mixer.setSend)
                    if let problem = status.sendProblem { Warning(problem) }
                } header: {
                    Text("Other Apps")
                } footer: {
                    Footnote("For screen recorders and other apps that record from a microphone. Choose a virtual device here, such as BlackHole or Loopback, and the same one as the microphone there. It carries what goes on air, also while you are off air.")
                }
            }
        }
        .formStyle(.grouped)
        // The devices can change while this is open.
        .task {
            while !Task.isCancelled {
                await mixer.refresh()
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
        .sheet(isPresented: $editingStation) { StationSheet(address: model.config.stationAddress) }
    }

    // MARK: Station

    private var station: some View {
        LabeledContent("Shoutcast") {
            HStack {
                Text(model.config.stationAddress.ifEmpty("Not set up")).foregroundStyle(.secondary)
                Button(model.station == nil ? "Set Up…" : "Change…") { editingStation = true }
                    .disabled(mixer.isOnAir || model.goingLive)
            }
        }
    }

    // MARK: Recording

    @ViewBuilder
    private var recording: some View {
        let recording = mixer.status?.recording
        let active = recording?.active == true
        FolderField(title: "Save in", path: Binding(
            get: { model.config.recordingFolder },
            set: { model.setRecordingFolder($0) }
        ))
        .disabled(active)
        if let left = model.recordingSpace { LabeledContent("Room for", value: RecordingSpace.label(left)) }
        if let file = recording?.file {
            LabeledContent(active ? "File" : "Last recording") {
                HStack {
                    Text((file as NSString).lastPathComponent).lineLimit(1).truncationMode(.middle).help(file)
                    Button("Show in Finder", systemImage: "magnifyingglass.circle.fill") {
                        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: file)])
                    }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
                    .help("Show in Finder")
                }
            }
        }
    }
}

/// One tab: its form, a notice when Bridge is not running, and the shared Save bar.
private struct SettingsPane<Content: View>: View {
    @EnvironmentObject var model: AppModel
    @ViewBuilder var content: Content

    var body: some View {
        Form {
            if !model.macSettings.loaded {
                Section {
                    HStack {
                        Label("Bridge is not running.", systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.orange)
                        Spacer()
                        Button("Start Services") { Task { await model.startServices() } }
                            .disabled(model.busy)
                    }
                }
            }
            content
        }
        .formStyle(.grouped)
        .safeAreaInset(edge: .bottom, spacing: 0) { saveBar }
        .task {
            // Reopening the window must not throw away edits that were never saved.
            if !model.settingsDirty { await model.loadMacSettings() }
        }
    }

    private var saveBar: some View {
        HStack {
            if !model.settingsError.isEmpty {
                Text(model.settingsError).foregroundStyle(.red)
            } else if model.settingsDirty {
                Text("Unsaved changes").foregroundStyle(.secondary)
            } else {
                Text(model.settingsMessage).foregroundStyle(.secondary)
            }
            Spacer()
            Button("Revert") { Task { await model.loadMacSettings() } }
                .disabled(!model.settingsDirty || model.settingsSaving)
            Button("Save") { Task { await model.saveSettings() } }
                .keyboardShortcut("s", modifiers: .command)
                .buttonStyle(.borderedProminent)
                .disabled(!model.settingsDirty || model.settingsSaving)
        }
        .font(.callout)
        .padding(12)
        .background(.bar)
        .overlay(alignment: .top) { Divider() }
    }
}

private struct BridgeSettings: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        SettingsPane {
            Section("Media Bridge") {
                HStack {
                    Text(model.bridgeLink.title).foregroundStyle(.secondary)
                    Spacer()
                    Button("Disconnect") { Task { await model.disconnectBridge() } }
                        .disabled(!model.bridge.connected)
                    Button("Restart") { Task { await model.restartBridge() } }
                        .disabled(model.busy)
                }
            }
            Section("Sources") {
                Toggle("Spotify", isOn: $model.macSettings.serviceSpotify)
                Toggle("TIDAL", isOn: $model.macSettings.serviceTidal)
                Toggle("YouTube", isOn: $model.macSettings.serviceYoutube)
                Toggle("Local library", isOn: $model.macSettings.serviceLocal)
            }
            .disabled(!model.macSettings.loaded)
        }
    }
}

private struct LibrarySettings: View {
    @EnvironmentObject var model: AppModel

    private var webPlayer: URL? {
        URL(string: model.macSettings.navidromeUrl.trimmed).flatMap { ["http", "https"].contains($0.scheme) && $0.host != nil ? $0 : nil }
    }

    var body: some View {
        SettingsPane {
            Section("Local Library") {
                FolderField(title: "Music folder", path: $model.macSettings.navidromeMusicFolder)
            }
            .disabled(!model.macSettings.loaded)
            Section("Navidrome Account") {
                TextField("Username", text: $model.macSettings.navidromeUsername)
                SecureField("Password", text: $model.macSettings.navidromePassword)
                TextField("Server URL", text: $model.macSettings.navidromeUrl)
                LabeledContent("Web player") {
                    Button("Open in Browser") { if let webPlayer { NSWorkspace.shared.open(webPlayer) } }
                        .disabled(webPlayer == nil || model.libraryDown)
                        .help(model.libraryDown ? "Navidrome is not running" : "Browse and manage the library in Navidrome")
                }
            }
            .disabled(!model.macSettings.loaded)
        }
    }
}

/// Paths, ports, and secrets that are set once per Mac.
private struct AdvancedSettings: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        SettingsPane {
            Section {
                TextField("Navidrome", text: $model.config.navidromeBinary, prompt: Text("Automatic"))
                FolderField(title: "Navidrome data", path: $model.config.navidromeDataFolder)
            } header: {
                Text("Navidrome")
            } footer: {
                Footnote("Saved as you type. Used the next time it starts.")
            }
            .onChange(of: model.config) { model.saveConfig() }
            Section("Device Connection") {
                SecureField("Ingress secret", text: $model.macSettings.deviceIngressSecret)
            }
            .disabled(!model.macSettings.loaded)
            Section {
                Toggle("Play Spotify in Chrome", isOn: $model.config.spotifyInChrome)
            } footer: {
                Footnote("Turn on if Spotify does not play in the app. Then choose Restart in the Bridge tab.")
            }
            Section("Players") {
                TextField("Chrome", text: $model.macSettings.chromeExecutablePath)
                TextField("Chrome profile folder", text: $model.macSettings.chromeUserDataDir, prompt: Text("Optional"))
                TextField("Chrome debugging port", value: $model.macSettings.chromeDebuggingPort, format: .number.grouping(.never))
                TextField("TIDAL", text: $model.macSettings.tidalExecutablePath)
                TextField("TIDAL debugging port", value: $model.macSettings.tidalDebuggingPort, format: .number.grouping(.never))
                TextField("mpv", text: $model.macSettings.mpvPath)
                TextField("mpv socket", text: $model.macSettings.mpvSocketPath, prompt: Text("Optional"))
            }
            .disabled(!model.macSettings.loaded)
        }
    }
}
