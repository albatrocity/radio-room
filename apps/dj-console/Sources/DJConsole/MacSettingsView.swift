import SwiftUI

/// The Settings window (⌘,). It edits both local daemons, with one Save for whichever changed.
struct MacSettingsView: View {
    var body: some View {
        TabView {
            BridgeSettings().tabItem { Label("Bridge", systemImage: "point.3.connected.trianglepath.dotted") }
            LibrarySettings().tabItem { Label("Library", systemImage: "music.note.house") }
            FarragoSettings().tabItem { Label("Farrago", systemImage: "square.grid.3x3") }
            DuckingSettings().tabItem { Label("Ducking", systemImage: "waveform.path") }
            AdvancedSettings().tabItem { Label("Advanced", systemImage: "gearshape.2") }
        }
        .frame(width: 640, height: 600)
    }
}

/// One tab: its form, a notice when the daemon it edits is not running, and the shared Save bar.
private struct SettingsPane<Content: View>: View {
    @EnvironmentObject var model: AppModel
    var unavailable: String?
    @ViewBuilder var content: Content

    var body: some View {
        Form {
            if let unavailable {
                Section {
                    HStack {
                        Label(unavailable, systemImage: "exclamationmark.triangle.fill")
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

private extension AppModel {
    var localUnavailable: String? { macSettings.localLoaded ? nil : "local-remote is not running." }
    var bridgeUnavailable: String? { macSettings.bridgeLoaded ? nil : "Bridge is not running." }
}

private struct BridgeSettings: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        SettingsPane(unavailable: model.localUnavailable ?? model.bridgeUnavailable) {
            Section("Media Bridge") {
                Toggle("Run Bridge", isOn: $model.macSettings.bridgeEnabled)
                Toggle("Connect to the room when it starts", isOn: $model.macSettings.bridgeAutoConnect)
                    .disabled(!model.macSettings.bridgeEnabled)
                HStack {
                    Text(model.bridgeLink.title).foregroundStyle(.secondary)
                    Spacer()
                    Button("Disconnect") { Task { await model.disconnectBridge() } }
                        .disabled(!model.bridge.connected)
                    Button("Restart") { Task { await model.restartBridge() } }
                }
            }
            .disabled(!model.macSettings.localLoaded)
            Group {
                Section("Sources") {
                    Toggle("Spotify", isOn: $model.macSettings.serviceSpotify)
                    Toggle("TIDAL", isOn: $model.macSettings.serviceTidal)
                    Toggle("YouTube", isOn: $model.macSettings.serviceYoutube)
                    Toggle("Local library", isOn: $model.macSettings.serviceLocal)
                }
                // The mixer plays them in Simple mode, so there is no device to choose.
                if model.config.mode == .advanced {
                    Section {
                        speechDevice
                    } header: {
                        Text("Speech and Segment Themes")
                    } footer: {
                        Footnote("Use a Loopback or BlackHole output, and add the same device as a source in Audio Hijack.")
                    }
                }
                Section {
                    TextField("File", text: $model.macSettings.bridgeNowPlayingPath)
                } header: {
                    Text("Now Playing")
                } footer: {
                    Footnote("Bridge writes the current track to this file for Audio Hijack to read.")
                }
            }
            .disabled(!model.macSettings.bridgeLoaded)
        }
    }

    @ViewBuilder
    private var speechDevice: some View {
        let device = model.macSettings.ttsAudioDevice
        let devices = model.macSettings.audioDevices
        if devices.isEmpty {
            TextField("Output device", text: $model.macSettings.ttsAudioDevice)
            if !model.macSettings.audioDevicesError.isEmpty {
                Text(model.macSettings.audioDevicesError).foregroundStyle(.secondary)
            }
        } else {
            Picker("Output device", selection: $model.macSettings.ttsAudioDevice) {
                Text("None (speech and themes off)").tag("")
                ForEach(devices) { Text($0.label).tag($0.id) }
                if !device.isEmpty, !devices.contains(where: { $0.id == device }) {
                    Text("\(device) (not connected)").tag(device)
                }
            }
        }
        Button("Refresh Devices") { Task { await model.refreshAudioDevices() } }
    }
}

private struct LibrarySettings: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        SettingsPane(unavailable: model.bridgeUnavailable) {
            Section("Local Library") {
                FolderField(title: "Music folder", path: $model.macSettings.navidromeMusicFolder)
            }
            .disabled(!model.macSettings.bridgeLoaded)
            Section("Navidrome Account") {
                TextField("Username", text: $model.macSettings.navidromeUsername)
                SecureField("Password", text: $model.macSettings.navidromePassword)
                TextField("Server URL", text: $model.macSettings.navidromeUrl)
            }
            .disabled(!model.macSettings.bridgeLoaded)
        }
    }
}

private struct FarragoSettings: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        SettingsPane(unavailable: model.localUnavailable) {
            Group {
                Section {
                    // The soundboard is the only thing that uses OSC, so one switch covers both.
                    Toggle("Use the Farrago soundboard", isOn: Binding(
                        get: { model.macSettings.soundboardEnabled },
                        set: {
                            model.macSettings.soundboardEnabled = $0
                            model.macSettings.oscEnabled = $0
                        }
                    ))
                }
                Section {
                    TextField("Host", text: $model.macSettings.oscHost)
                    TextField("Farrago input port", value: $model.macSettings.oscPort, format: .number.grouping(.never))
                    TextField("Farrago output port", value: $model.macSettings.soundboardOscListenPort, format: .number.grouping(.never))
                    Button("Send Test") { Task { await model.testOsc() } }
                } header: {
                    Text("OSC Connection")
                } footer: {
                    Footnote("Match these to Farrago's OSC settings. The two ports must differ.")
                }
            }
            .disabled(!model.macSettings.localLoaded)
        }
    }
}

private struct DuckingSettings: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        SettingsPane(unavailable: model.localUnavailable) {
            if model.config.mode == .simple {
                Text("These settings are for Loopback. While this app handles the audio, use the Mixer page.")
                    .foregroundStyle(.secondary)
            } else if model.macSettings.localLoaded && !model.duckingAvailable {
                Text("This local-remote build has no ducking engine. Update the DJ Mac pack to use it.")
                    .foregroundStyle(.secondary)
            }
            Group {
                Section("Device") {
                    TextField("Name", text: $model.macSettings.duckingDeviceName)
                    TextField("UID", text: $model.macSettings.duckingDeviceUid, prompt: Text("Optional"))
                }
                Section {
                    channelRow("Voices (sidechain)", left: $model.macSettings.sidechainLeft, right: $model.macSettings.sidechainRight)
                    channelRow("Programme", left: $model.macSettings.programmeLeft, right: $model.macSettings.programmeRight)
                    channelRow("Output", left: $model.macSettings.outputLeft, right: $model.macSettings.outputRight)
                } header: {
                    Text("Channels")
                } footer: {
                    Footnote("Left and right channel numbers on the device, starting at 1.")
                }
                Section {
                    TextField("Ratio", value: $model.macSettings.ratio, format: .number)
                    TextField("Attack (ms)", value: $model.macSettings.attackMs, format: .number)
                    TextField("Release (ms)", value: $model.macSettings.releaseMs, format: .number)
                    TextField("Knee (dB)", value: $model.macSettings.kneeDb, format: .number)
                    TextField("Makeup gain (dB)", value: $model.macSettings.makeupDb, format: .number)
                    TextField("Sidechain high-pass (Hz)", value: $model.macSettings.sidechainHpfHz, format: .number)
                } header: {
                    Text("Compressor")
                } footer: {
                    Footnote("On, bypass, and threshold are on the Ducking page. Set the high-pass to 0 to turn it off.")
                }
            }
            .disabled(!model.duckingAvailable)
        }
    }

    private func channelRow(_ title: String, left: Binding<Int>, right: Binding<Int>) -> some View {
        LabeledContent(title) {
            HStack {
                TextField("Left", value: left, format: .number.grouping(.never)).frame(width: 56)
                TextField("Right", value: right, format: .number.grouping(.never)).frame(width: 56)
            }
            .labelsHidden()
        }
    }
}

/// Paths, ports, and secrets that are set once per Mac.
private struct AdvancedSettings: View {
    @EnvironmentObject var model: AppModel
    @State private var confirmingSimple = false

    var body: some View {
        SettingsPane {
            audioMode
            Section {
                TextField("local-remote", text: $model.config.localRemoteBinary, prompt: Text("Automatic"))
                TextField("Navidrome", text: $model.config.navidromeBinary, prompt: Text("Automatic"))
                FolderField(title: "Navidrome data", path: $model.config.navidromeDataFolder)
            } header: {
                Text("Services This App Starts")
            } footer: {
                Footnote("Saved as you type. Used the next time a service starts.")
            }
            .onChange(of: model.config) { model.saveConfig() }
            Section("Device Connection") {
                TextField("API URL", text: $model.macSettings.platformApiBaseUrl)
                SecureField("Ingress secret", text: $model.macSettings.deviceIngressSecret)
                TextField("Bridge restart room ID", text: $model.macSettings.roomId)
                TextField("local-remote address", text: $model.macSettings.httpListen)
            }
            .disabled(!model.macSettings.localLoaded)
            Section {
                Toggle("Watch a Now Playing file", isOn: $model.macSettings.nowPlayingEnabled)
                TextField("File", text: $model.macSettings.nowPlayingFilePath)
            } header: {
                Text("Now Playing Without Bridge")
            } footer: {
                Footnote("Off while Bridge runs, because Bridge reports the track itself.")
            }
            .disabled(!model.macSettings.localLoaded || model.macSettings.bridgeEnabled)
            Section("Bridge Process") {
                TextField("Default room ID", text: $model.macSettings.bridgeDefaultRoomId)
                TextField("Bridge address", text: $model.macSettings.bridgeHttpListen)
            }
            .disabled(!model.macSettings.bridgeLoaded)
            Section("Players") {
                TextField("Chrome", text: $model.macSettings.chromeExecutablePath)
                TextField("Chrome profile folder", text: $model.macSettings.chromeUserDataDir, prompt: Text("Optional"))
                TextField("Chrome debugging port", value: $model.macSettings.chromeDebuggingPort, format: .number.grouping(.never))
                TextField("TIDAL", text: $model.macSettings.tidalExecutablePath)
                TextField("TIDAL debugging port", value: $model.macSettings.tidalDebuggingPort, format: .number.grouping(.never))
                TextField("mpv", text: $model.macSettings.mpvPath)
                TextField("mpv socket", text: $model.macSettings.mpvSocketPath, prompt: Text("Optional"))
            }
            .disabled(!model.macSettings.bridgeLoaded)
        }
    }

    private var audioMode: some View {
        Section {
            Picker("Audio handled by", selection: Binding(
                get: { model.config.mode },
                set: { mode in
                    if mode == .simple { confirmingSimple = true } else { Task { await model.setMode(mode) } }
                }
            )) {
                ForEach(RuntimeMode.allCases) { Text($0.title).tag($0) }
            }
            .disabled(model.busy || model.mixer.isRecording || model.mixer.isOnAir || !Self.engineSupported)
            .confirmationDialog("Let this app handle the audio?", isPresented: $confirmingSimple) {
                Button("Use This App") { Task { await model.setMode(.simple) } }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Music will play only through this app's mixer. Audio Hijack will no longer hear it, so do not switch while you are on air.")
            }
        } header: {
            Text("Audio")
        } footer: {
            Footnote(Self.engineSupported
                ? "The preview mixes, records, and broadcasts the show from the Mixer page. It cannot be changed while on air or recording."
                : "This app needs macOS 14.2 or later to handle the audio.")
        }
    }

    private static let engineSupported: Bool = {
        if #available(macOS 14.2, *) { return true }
        return false
    }()
}
