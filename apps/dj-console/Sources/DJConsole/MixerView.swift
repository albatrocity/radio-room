import SwiftUI

/// Simple mode's mixer: what is listened on, the mics, and the music under them.
struct MixerView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel

    var body: some View {
        Group {
            if let status = mixer.status {
                controls(status)
            } else {
                ContentUnavailableView {
                    Label("The mixer is not running", systemImage: "slider.vertical.3")
                } description: {
                    Text("Start it to set up your mic and headphones.")
                } actions: {
                    Button("Start Mixer") { Task { await model.startMixer() } }
                        .disabled(model.busy)
                }
            }
        }
        .task { await mixer.watch() }
    }

    private func controls(_ status: EngineStatus) -> some View {
        Form {
            if !mixer.error.isEmpty { Section { Warning(mixer.error) } }
            if let broadcast = status.broadcast { OnAirSection(mixer: mixer, broadcast: broadcast) }
            Section { listening(status) } header: {
                Text(mixer.usesDesk ? "Hardware Mixer" : "Listening")
            } footer: {
                if mixer.routingIsFixed {
                    Footnote("These stay as they are while you are on air or recording.")
                } else if mixer.usesDesk {
                    Footnote("Music, speech, voicemail, and themes go out to the mixer. Only what comes back is broadcast and recorded. Listen on the mixer.")
                }
            }
            Section { mics(status) } header: {
                Text("Mics")
            } footer: {
                if mixer.usesDesk {
                    Footnote("Add the inputs that carry each mic from the hardware mixer. They only duck the music, and are not heard twice.")
                } else if !mixer.mics.isEmpty {
                    Footnote("Turn off Hear Myself if your interface already plays your mic in your headphones.")
                }
            }
            Section { music(status) } header: {
                Text("Music")
            } footer: {
                Footnote("Every player shares one level.")
            }
            if let ducking = status.ducking {
                Section { DuckingControls(mixer: mixer, ducking: ducking) } header: {
                    Text("Ducking")
                } footer: {
                    Footnote("Music drops when anything set to Duck Music is louder than the threshold. Compare it with that mic's Signal while you talk.")
                }
            }
            if let clips = status.clips { clipSections(clips) }
            if let loudness = status.loudness {
                Section { LoudnessControls(mixer: mixer, loudness: loudness) } header: {
                    Text("Broadcast Loudness")
                } footer: {
                    Footnote("Changes the broadcast and recordings, not \(mixer.usesDesk ? "what goes out to the mixer" : "your headphones"). Music on streaming services is about -14 LUFS.")
                }
            }
            Section("Recording") { recording(status.recording) }
        }
        .formStyle(.grouped)
    }

    // MARK: Recording

    @ViewBuilder
    private func recording(_ recording: EngineStatus.Recording) -> some View {
        LabeledContent {
            Button(recording.active ? "Stop" : "Record", systemImage: recording.active ? "stop.fill" : "record.circle") {
                Task { await model.toggleRecording() }
            }
            .tint(.red)
            .disabled(!recording.active && mixer.status?.running != true)
        } label: {
            if recording.active {
                Label(RecordingSpace.clock(recording.seconds), systemImage: "record.circle.fill")
                    .monospacedDigit()
                    .foregroundStyle(.red)
            } else {
                Text("Record the mix")
            }
        }
        if let problem = recording.problem { Warning(problem) }
        FolderField(title: "Save in", path: Binding(
            get: { model.config.recordingFolder },
            set: {
                model.config.recordingFolder = $0
                model.saveConfig()
            }
        ))
        .disabled(recording.active)
        space(model.recordingSpace)
        if let file = recording.file {
            LabeledContent(recording.active ? "File" : "Last recording") {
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

    @ViewBuilder
    private func space(_ left: TimeInterval?) -> some View {
        if let left {
            LabeledContent("Room for", value: RecordingSpace.label(left))
            if left < RecordingSpace.low {
                Warning("This disk is nearly full. Free some space or choose another folder.")
            }
        } else {
            Warning("This folder was not found. Its disk may not be connected.")
        }
    }

    // MARK: Headphones

    @ViewBuilder
    private func listening(_ status: EngineStatus) -> some View {
        if status.desk != nil {
            Toggle("Use a hardware mixer", isOn: Binding(get: { mixer.usesDesk }, set: { mixer.setDesk($0) }))
                .disabled(mixer.routingIsFixed)
        }
        if mixer.usesDesk { desk(status) } else { headphones(status) }
        buffer(status)
    }

    @ViewBuilder
    private func desk(_ status: EngineStatus) -> some View {
        Group {
            DevicePicker(
                title: "Interface", chosen: status.deskInterface ?? "", devices: mixer.deskInterfaces,
                none: "Choose…", choose: mixer.setDeskInterface
            )
            PairPicker(title: "Music goes out on", kind: "Outputs", first: status.deskOutput ?? 1, pairs: mixer.deskOutputs, choose: mixer.setDeskOutput)
            PairPicker(title: "Mix comes back on", kind: "Inputs", first: status.deskReturn ?? 0, pairs: mixer.deskReturns, choose: mixer.setDeskReturn)
        }
        .disabled(mixer.routingIsFixed)
        if let fault = status.fault {
            Warning(fault)
        } else if status.deskSilent == true {
            Warning("Music is going out, but nothing is coming back. Check the mixer's levels and the inputs chosen here.")
        }
        LevelRow(title: "Mix coming back", levels: mixer.levels, value: \.airDb)
    }

    @ViewBuilder
    private func buffer(_ status: EngineStatus) -> some View {
        if let frames = status.bufferFrames {
            Picker("Buffer", selection: Binding(get: { frames }, set: { mixer.setBuffer($0) })) {
                ForEach(MixerModel.bufferSizes, id: \.self) { Text("\($0) samples").tag($0) }
            }
            .disabled(mixer.routingIsFixed)
            .help("Smaller means less delay, and more risk of dropouts")
            if status.running, let ms = status.latencyMs {
                LabeledContent(
                    mixer.usesDesk ? "Delay through the Mac" : "Delay in headphones",
                    value: String(format: "About %.1f ms", ms)
                )
                .help("What macOS reports for these devices")
            }
            if status.running, let used = status.bufferInUse, used > 0, used != frames {
                Text("This device is using \(used) samples.").foregroundStyle(.secondary)
            }
            if let dropouts = status.dropouts, dropouts > 0 {
                Warning("\(dropouts) \(dropouts == 1 ? "dropout" : "dropouts") since the devices opened. Choose a larger buffer if this keeps rising.")
            }
        }
    }

    @ViewBuilder
    private func headphones(_ status: EngineStatus) -> some View {
        DevicePicker(title: "Headphones", chosen: status.monitor, devices: mixer.outputs, choose: mixer.setMonitor)
        if let fault = status.fault {
            Warning(fault)
        } else if status.running, status.monitorDevice == nil {
            Warning("The chosen headphones are not connected, so you will not hear the mix.")
        } else if mixer.usesMacSpeakers {
            Warning("This plays through the Mac's speakers. An open mic will squeal, so choose headphones first.")
        }
        LevelRow(title: "Mix", levels: mixer.levels, value: \.airDb)
    }

    // MARK: Mics

    @ViewBuilder
    private func mics(_ status: EngineStatus) -> some View {
        if !mixer.usesDesk {
            DevicePicker(title: "Interface or mic", chosen: status.mic, devices: mixer.inputs, choose: mixer.setMic)
        }
        if status.micPermission == .denied {
            Warning("Listening Room may not use the microphone.")
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
                Link("Open Privacy Settings…", destination: url)
            }
        } else if !mixer.usesDesk, !mixer.mics.isEmpty, status.running, status.micDevice == nil, status.micPermission == .allowed {
            Warning("The chosen mic is not connected.")
        }
        ForEach(mixer.mics, id: \.id) { mic in
            MicStrip(mixer: mixer, id: mic.id, strip: mic.strip, showsMissing: status.micDevice != nil)
        }
        Button("Add Mic", systemImage: "plus") { mixer.addMic() }
            .disabled(mixer.nextInput == nil || mixer.mics.count == status.strips.count)
            .help(mixer.nextInput == nil ? "Every input on this device already has a strip" : "Add another input. It starts muted")
    }

    // MARK: Speech, voicemail, and themes

    @ViewBuilder
    private func clipSections(_ clips: [String: EngineStatus.Clip]) -> some View {
        Section("Speech") { clip("speech", clips) }
        if let board = clips["soundboard"] {
            Section { soundboard(board) } header: {
                Text("Soundboard")
            } footer: {
                Footnote("The level of every tile together. Each tile has its own level and ducking on the Soundboard page.")
            }
        }
        Section { clip("ducked", clips) } header: {
            Text("Voicemail and Segment Themes")
        } footer: {
            Footnote("Speech, voicemail, and themes are recorded with the rest of the mix.")
        }
    }

    @ViewBuilder
    private func soundboard(_ strip: EngineStatus.Clip) -> some View {
        GainSlider(title: "Level", gain: strip.gain) { mixer.setClipGain("soundboard", $0) }
        LevelRow(title: "Signal", levels: mixer.levels, clip: "soundboard")
        Button("Stop All", systemImage: "stop.fill") { model.board.stopAll() }
            .disabled(!strip.isPlaying)
    }

    @ViewBuilder
    private func clip(_ player: String, _ clips: [String: EngineStatus.Clip]) -> some View {
        if let clip = clips[player] {
            GainSlider(title: "Level", gain: clip.gain) { mixer.setClipGain(player, $0) }
            LevelRow(title: "Signal", levels: mixer.levels, clip: player)
            LabeledContent {
                Button("Stop", systemImage: "stop.fill") { Task { await mixer.stopClip(player) } }
                    .disabled(!clip.isPlaying)
                    .help("Stop what is playing now")
            } label: {
                Toggle("Duck Music", isOn: Binding(get: { clip.duckAudio }, set: { mixer.setClipDucks(player, $0) }))
                    .toggleStyle(.checkbox)
            }
            if let problem = clip.problem { Warning(problem) }
        }
    }

    // MARK: Music

    @ViewBuilder
    private func music(_ status: EngineStatus) -> some View {
        GainSlider(title: "Level", gain: status.programmeGain, change: mixer.setMusicGain)
        LevelRow(title: "Players", levels: mixer.levels, value: \.programmeDb)
        // An older engine has no ducking settings, so its section is missing.
        if status.ducking == nil { DuckedBy(levels: mixer.levels) }
        if let loss = mixer.musicLossDb, let channels = status.playerChannels {
            Warning(String(
                format: "Music arrives %.0f dB too quiet, because the Mac's sound output has %d channels. Choose a stereo output in System Settings → Sound.",
                loss, channels
            ))
        }
        if status.programmeSilent {
            Warning("A player is running but no sound arrives. Allow Listening Room under System Audio Recording.")
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                Link("Open Privacy Settings…", destination: url)
            }
        } else if status.tappedProcesses == 0 {
            Text("No players found. Start services, then play something in the room.")
                .foregroundStyle(.secondary)
        }
    }
}

private struct DuckedBy: View {
    let levels: MixerLevels

    var body: some View {
        LevelRow(title: "Ducked by", levels: levels, value: \.gainReductionDb, isReduction: true)
    }
}

private struct DuckingControls: View {
    @ObservedObject var mixer: MixerModel
    let ducking: EngineStatus.Ducking
    @State private var showsAdvanced = false

    var body: some View {
        Toggle("Duck the music under voices", isOn: Binding(
            get: { ducking.enabled }, set: { mixer.setDucking(\.enabled, "enabled", $0) }
        ))
        DuckedBy(levels: mixer.levels)
        Group {
            slider("Threshold", \.thresholdDb, "thresholdDb", in: -60...0, step: 0.5) { String(format: "%.1f dB", $0) }
                .help("Lower it if quiet talking does not duck the music")
            slider("Drop music by at most", \.maxReductionDb, "maxReductionDb", in: 0...40, step: 1) { String(format: "%.0f dB", $0) }
                .help("Louder voices push the music down further, up to this")
            slider("Recovery", \.releaseMs, "releaseMs", in: 50...5000, step: 50) { String(format: "%.2f s", $0 / 1000) }
                .help("How slowly the music comes back after you stop talking")
            DisclosureGroup("Advanced", isExpanded: $showsAdvanced) {
                VStack(alignment: .leading, spacing: 10) {
                    slider("Attack", \.attackMs, "attackMs", in: 0.1...200, step: 0.1) { String(format: "%.1f ms", $0) }
                        .help("How quickly the music drops")
                    slider("Ratio", \.ratio, "ratio", in: 1...100, step: 1) { String(format: "%.0f : 1", $0) }
                    slider("Knee", \.kneeDb, "kneeDb", in: 0...24, step: 1) { String(format: "%.0f dB", $0) }
                        .help("How gradually ducking starts around the threshold")
                    slider("Low cut", \.lowCutHz, "lowCutHz", in: 0...500, step: 10) { $0 == 0 ? "Off" : String(format: "%.0f Hz", $0) }
                        .help("Keeps rumble and mic bumps from ducking the music")
                    Button("Reset Ducking") { mixer.resetDucking() }
                        .help("Go back to the settings your show has always used")
                }
                .padding(.vertical, 6)
            }
        }
        .disabled(!ducking.enabled)
    }

    private func slider(
        _ title: String, _ setting: WritableKeyPath<EngineStatus.Ducking, Double>, _ name: String,
        in range: ClosedRange<Double>, step: Double, label: @escaping (Double) -> String
    ) -> some View {
        SettingSlider(title: title, value: ducking[keyPath: setting], range: range, step: step, label: label) {
            mixer.setDucking(setting, name, $0)
        }
    }
}

private struct LoudnessControls: View {
    @ObservedObject var mixer: MixerModel
    let loudness: EngineStatus.Loudness

    var body: some View {
        Toggle("Maximize", isOn: Binding(
            get: { loudness.maximize }, set: { mixer.setLoudness(\.maximize, "maximize", $0) }
        ))
        .help("Raises the mix to the level people expect from a stream")
        LoudnessRow(levels: mixer.levels)
        LevelRow(title: "Limited by", levels: mixer.levels, value: \.limited, isReduction: true)
        if loudness.maximize {
            slider("Threshold", \.thresholdDb, "thresholdDb", in: -20...0)
                .help("Lower is louder. Peaks above it are limited")
            slider("Ceiling", \.ceilingDb, "ceilingDb", in: -6...(-0.1))
                .help("No peak goes above this")
            LabeledContent("Raises the mix by", value: String(format: "%.1f dB", loudness.raisedDb))
        }
    }

    private func slider(
        _ title: String, _ setting: WritableKeyPath<EngineStatus.Loudness, Double>, _ name: String, in range: ClosedRange<Double>
    ) -> some View {
        SettingSlider(
            title: title, value: loudness[keyPath: setting], range: range, step: 0.1,
            label: { String(format: "%.1f dB", $0) }
        ) { mixer.setLoudness(setting, name, $0) }
    }
}

private struct LoudnessRow: View {
    @ObservedObject var levels: MixerLevels

    var body: some View {
        let lufs = levels.now.airLufs ?? EngineLevels.silent
        LabeledContent("Loudness", value: lufs < -60 ? "—" : String(format: "%.1f LUFS", lufs))
            .monospacedDigit()
            .help("How loud the last 3 seconds sound")
    }
}

private struct SettingSlider: View {
    let title: String
    let value: Double
    let range: ClosedRange<Double>
    let step: Double
    let label: (Double) -> String
    let change: (Double) -> Void

    var body: some View {
        LabeledContent(title) {
            HStack {
                // Rounds here, because a slider with a step draws a tick for each one.
                Slider(value: Binding(
                    get: { value },
                    set: { moved in
                        let next = min(max((moved / step).rounded() * step, range.lowerBound), range.upperBound)
                        if next != value { change(next) }
                    }
                ), in: range) { Text(title) }
                .labelsHidden()
                .frame(minWidth: 160)
                Text(label(value))
                    .monospacedDigit()
                    .frame(width: 70, alignment: .trailing)
            }
        }
    }
}

private struct MicStrip: View {
    @ObservedObject var mixer: MixerModel
    let id: Int
    let strip: EngineStatus.Strip
    /// A missing device has its own warning.
    let showsMissing: Bool

    private var title: String { "Mic \(strip.input)" }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Picker("Input", selection: Binding(get: { strip.input }, set: { mixer.setInput(id, $0) })) {
                    ForEach(inputs, id: \.self) { Text("Input \($0)").tag($0) }
                }
                .labelsHidden()
                .fixedSize()
                Spacer()
                Toggle(isOn: Binding(get: { strip.mute }, set: { mixer.setMute(id, $0) })) {
                    Label(strip.mute ? "Muted" : "On", systemImage: strip.mute ? "mic.slash.fill" : "mic.fill")
                        .frame(width: 72)
                }
                .toggleStyle(.button)
                .tint(.red)
                .help(strip.mute ? "Turn this mic on" : "Mute this mic")
                Button("Remove \(title)", systemImage: "minus.circle") { mixer.removeMic(id) }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
                    .help("Remove this mic")
            }
            if showsMissing && !strip.present {
                Warning("This device has no input \(strip.input).")
            }
            GainSlider(title: "Level", gain: strip.gain) { mixer.setGain(id, $0) }
            LevelRow(title: "Signal", levels: mixer.levels, strip: id)
            HStack(spacing: 20) {
                Toggle("Duck Music", isOn: Binding(get: { strip.duckAudio }, set: { mixer.setDucks(id, $0) }))
                if !mixer.usesDesk {
                    Toggle("Hear Myself", isOn: Binding(get: { strip.inMonitor }, set: { mixer.setHeard(id, $0) }))
                }
            }
            .toggleStyle(.checkbox)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
    }

    /// Inputs this strip can move to. Its own stays listed even when the device is missing.
    private var inputs: [Int] {
        let used = Set(mixer.mics.filter { $0.id != id }.map(\.strip.input)).union(mixer.returnInputs)
        return Set(1...max(mixer.micChannels, 1)).subtracting(used).union([strip.input]).sorted()
    }
}

private struct DevicePicker: View {
    let title: String
    let chosen: String
    let devices: [EngineDevice]
    var none = "Mac default"
    let choose: (String) -> Void

    private var selected: String { MixerModel.match(chosen, in: devices)?.uid ?? chosen }

    var body: some View {
        Picker(title, selection: Binding(get: { selected }, set: { choose($0) })) {
            Text(none).tag("")
            Divider()
            ForEach(devices) { Text($0.name).tag($0.uid) }
            // Keep the choice visible, because the engine waits for it to come back.
            if !selected.isEmpty, !devices.contains(where: { $0.uid == selected }) {
                Text("Not connected").tag(selected)
            }
        }
    }
}

/// Two neighbouring channels, by the number of the first.
private struct PairPicker: View {
    let title: String
    let kind: String
    let first: Int
    let pairs: [Int]
    let choose: (Int) -> Void

    var body: some View {
        Picker(title, selection: Binding(get: { first }, set: { choose($0) })) {
            // Keep the choice visible while the interface is away.
            if !pairs.contains(first) {
                Text(first > 0 ? label(first) : "Choose…").tag(first)
            }
            ForEach(pairs, id: \.self) { Text(label($0)).tag($0) }
        }
    }

    private func label(_ first: Int) -> String { "\(kind) \(first) and \(first + 1)" }
}

struct GainSlider: View {
    let title: String
    let gain: Double
    let change: (Double) -> Void

    var body: some View {
        LabeledContent(title) {
            HStack {
                Slider(
                    value: Binding(get: { GainScale.db(gain: gain) }, set: { change(GainScale.gain(db: $0)) }),
                    in: GainScale.range
                )
                .frame(minWidth: 160)
                Text(GainScale.label(db: GainScale.db(gain: gain)))
                    .monospacedDigit()
                    .frame(width: 70, alignment: .trailing)
            }
        }
        .contextMenu { Button("Reset to 0 dB") { change(1) } }
        .help("Right-click to reset")
    }
}

/// Watches the levels itself, so the rest of the page is not redrawn with it.
private struct LevelRow: View {
    let title: String
    @ObservedObject var levels: MixerLevels
    let read: (EngineLevels) -> Double
    let isReduction: Bool

    init(title: String, levels: MixerLevels, value: KeyPath<EngineLevels, Double>, isReduction: Bool = false) {
        self.title = title
        self.levels = levels
        self.read = { $0[keyPath: value] }
        self.isReduction = isReduction
    }

    init(title: String, levels: MixerLevels, strip: Int) {
        self.title = title
        self.levels = levels
        self.read = { $0.strips.indices.contains(strip) ? $0.strips[strip] : EngineLevels.silent }
        self.isReduction = false
    }

    init(title: String, levels: MixerLevels, clip: String) {
        self.title = title
        self.levels = levels
        self.read = { $0.clips?[clip] ?? EngineLevels.silent }
        self.isReduction = false
    }

    private var db: Double { read(levels.now) }

    private var tint: Color {
        if isReduction { return .orange }
        return db > -3 ? .red : db > -12 ? .yellow : .green
    }

    var body: some View {
        LabeledContent(title) {
            HStack {
                ProgressView(value: min(max(isReduction ? abs(db) / 30 : (db + 60) / 60, 0), 1))
                    .tint(tint)
                    .frame(minWidth: 160)
                Text(!isReduction && db <= -60 ? "—" : String(format: "%.1f dB", isReduction ? abs(db) : db))
                    .monospacedDigit()
                    .frame(width: 70, alignment: .trailing)
            }
        }
    }
}
