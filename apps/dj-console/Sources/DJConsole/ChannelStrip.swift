import SwiftUI

/// One channel: name, source, insert, level, and switches. A column, or a row in a narrow pane.
struct ChannelStrip<Source: View, Insert: View, Switches: View>: View {
    let name: String
    let color: Color
    let meter: MeterID
    let levels: MixerLevels
    let gain: Double
    let change: (Double) -> Void
    /// Shown beside the meter, on a strip that something turns down.
    var reduction: (value: KeyPath<EngineLevels, Double>, label: String)?
    /// Nil when it cannot be renamed.
    var naming: StripNaming?
    @ViewBuilder let source: Source
    @ViewBuilder let insert: Insert
    @ViewBuilder let switches: Switches
    @Environment(\.stripAxis) private var axis

    var body: some View {
        if axis == .vertical { column } else { row }
    }

    private var row: some View {
        RowFrame(name: name, color: color, naming: naming) {
            if reduction == nil { source } else { insert }
        } level: {
            Fader(label: "\(name) level", gain: gain, change: change).frame(height: 20)
            LevelScale().frame(height: 10)
            LevelMeter(levels: levels, meter: meter, label: name).frame(height: 8)
            if let reduction {
                ReductionMeter(levels: levels, value: reduction.value, label: reduction.label).frame(height: 4)
            }
        } controls: {
            readouts
            HStack(spacing: 4) {
                switches
                if reduction != nil { source.frame(maxWidth: .infinity) }
            }
            .frame(height: 20)
        }
    }

    private var readouts: some View {
        HStack(spacing: 4) {
            NumberField(text: GainScale.label(db: GainScale.db(gain: gain)), label: "\(name) level in dB") { typed in
                if let db = NumberField.number(typed) { change(GainScale.gain(db: db)) }
            }
            PeakReadout(levels: levels, meter: meter, label: name)
        }
    }

    private var column: some View {
        StripFrame(name: name, color: color, width: reduction == nil ? 92 : 102, naming: naming) {
            source.frame(height: 20)
            insert.frame(height: 20)
            readouts
            HStack(spacing: 4) {
                Fader(label: "\(name) level", gain: gain, change: change).frame(width: 28)
                LevelScale().frame(width: 18)
                LevelMeter(levels: levels, meter: meter, label: name).frame(width: 12)
                if let reduction {
                    ReductionMeter(levels: levels, value: reduction.value, label: reduction.label).frame(width: 6)
                }
            }
            .frame(minHeight: 150, maxHeight: .infinity)
            // Two rows on every strip, so that the faders line up.
            VStack(spacing: 4) { switches }.frame(height: 44, alignment: .top)
        }
    }
}

/// Renames a strip where its name is.
struct StripNaming {
    @Binding var isOn: Bool
    /// Empty shows the usual name.
    let save: (String) -> Void
}

private struct StripName: View {
    let name: String
    let isMaster: Bool
    let height: Double
    var naming: StripNaming?

    var body: some View {
        Group {
            if let naming, naming.isOn {
                StripNameField(name: name, naming: naming)
            } else {
                let text = Text(name)
                    .font(isMaster ? .callout.weight(.bold) : .caption.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                if let naming {
                    text
                        .contentShape(Rectangle())
                        .onTapGesture(count: 2) { naming.isOn = true }
                        .help("\(name). Double-click to rename")
                        .accessibilityAction(named: "Rename") { naming.isOn = true }
                } else {
                    text
                }
            }
        }
        .frame(height: height)
    }
}

/// Return or a click elsewhere saves. Escape does not.
private struct StripNameField: View {
    let name: String
    let naming: StripNaming
    @State private var typed = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        TextField("Name", text: $typed)
            .textFieldStyle(.plain)
            .labelsHidden()
            .font(.caption.weight(.semibold))
            .multilineTextAlignment(.center)
            .padding(.horizontal, 3)
            .frame(maxHeight: .infinity)
            .background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 3))
            .overlay(RoundedRectangle(cornerRadius: 3).stroke(Color.accentColor))
            .padding(.vertical, 1)
            .focused($isFocused)
            .onAppear {
                typed = name
                isFocused = true
            }
            .onSubmit(finish)
            .onExitCommand { naming.isOn = false }
            .onChange(of: isFocused) { _, now in if !now { finish() } }
    }

    private func finish() {
        guard naming.isOn else { return }
        naming.isOn = false
        if typed.trimmed != name { naming.save(typed) }
    }
}

/// A strip in a soft tint of its color. The master has none.
private struct StripBackground: ViewModifier {
    let color: Color?

    func body(content: Content) -> some View {
        content
            .background((color ?? .clear).opacity(StripColor.tint))
            .background(Color(nsColor: .controlBackgroundColor))
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).stroke(color?.opacity(0.45) ?? .secondary.opacity(0.25)))
    }
}

struct StripFrame<Content: View>: View {
    let name: String
    let color: Color?
    let width: Double
    var naming: StripNaming?
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 6) {
            StripName(name: name, isMaster: color == nil, height: 22, naming: naming)
                .padding(.horizontal, 6)
                .padding(.top, 2)
            VStack(spacing: 6) { content }
                .padding([.horizontal, .bottom], 6)
        }
        .frame(width: width)
        .frame(maxHeight: .infinity)
        .modifier(StripBackground(color: color))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(name)
    }
}

/// A channel lying down: name and source, then its level, then its switches.
struct RowFrame<Source: View, Level: View, Controls: View>: View {
    let name: String
    let color: Color?
    var naming: StripNaming?
    @ViewBuilder let source: Source
    @ViewBuilder let level: Level
    @ViewBuilder let controls: Controls

    var body: some View {
        HStack(spacing: 6) {
            VStack(spacing: 4) {
                StripName(name: name, isMaster: color == nil, height: 20, naming: naming)
                source.frame(maxWidth: .infinity).frame(height: 20)
            }
            .frame(width: 76)
            VStack(spacing: 1) { level }.frame(minWidth: 120, maxWidth: .infinity)
            VStack(spacing: 4) { controls }.frame(minWidth: 116, maxWidth: 128)
        }
        .padding(5)
        .modifier(StripBackground(color: color))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(name)
    }
}

/// Opens its device below the strips, and lights while it is working.
struct InsertSlot: View {
    let device: MixerDevice
    let isOn: Bool
    @Binding var open: MixerDevice?

    var body: some View {
        Button { open = open == device ? nil : device } label: {
            HStack(spacing: 4) {
                Circle().fill(isOn ? .green : .secondary.opacity(0.5)).frame(width: 6, height: 6)
                Text(device.name)
            }
            .font(.caption)
            .lineLimit(1)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(
                open == device ? Color.accentColor.opacity(0.35) : Color(nsColor: .controlColor),
                in: RoundedRectangle(cornerRadius: 4)
            )
            .overlay(RoundedRectangle(cornerRadius: 4).stroke(.secondary.opacity(0.25)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(open == device ? "Hide its settings" : "Show its settings below")
        .accessibilityValue(isOn ? "On" : "Off")
    }
}

/// Every strip but the master.
struct ChannelStrips: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    let status: EngineStatus
    @Binding var device: MixerDevice?
    /// The mic whose name is being typed.
    @State private var renaming: Int?
    @Environment(\.stripAxis) private var axis

    /// What the columns and the master need, side by side.
    static func columnsWidth(_ status: EngineStatus, mics: Int) -> Double {
        let clips = status.clips.map { clips in ["speech", "soundboard", "ducked"].filter { clips[$0] != nil }.count } ?? 0
        let addMic = mics < status.strips.count ? 40.0 : 0
        return Double(mics + clips) * 98 + addMic + 102 + 8 + 96 + 16
    }

    var body: some View {
        let layout = axis == .vertical ? AnyLayout(HStackLayout(spacing: 6)) : AnyLayout(VStackLayout(spacing: 4))
        layout {
            ForEach(mixer.mics, id: \.id) { mic($0.id, $0.strip) }
            if mixer.mics.count < status.strips.count { addMic }
            music
            if let clips = status.clips {
                clip("speech", "Speech", Color(hex: StripColor.speech), clips)
                clip("soundboard", "Soundboard", Color(hex: StripColor.soundboard), clips)
                clip("ducked", "VM + Themes", Color(hex: StripColor.clips), clips)
            }
        }
    }

    // MARK: Mics

    private func mic(_ id: Int, _ strip: EngineStatus.Strip) -> some View {
        ChannelStrip(
            name: strip.title, color: Color(hex: StripColor.mic), meter: .mic(id), levels: mixer.levels, gain: strip.gain,
            change: { mixer.setGain(id, $0) },
            naming: StripNaming(
                isOn: Binding(get: { renaming == id }, set: { renaming = $0 ? id : renaming == id ? nil : renaming }),
                save: { mixer.setName(id, $0) }
            )
        ) {
            Menu {
                Picker("Input", selection: Binding(get: { strip.input }, set: { mixer.setInput(id, $0) })) {
                    ForEach(inputs(id, strip), id: \.self) { Text("Input \($0)").tag($0) }
                }
                .pickerStyle(.inline)
                Divider()
                Button("Rename…") { renaming = id }
                Button("Remove Mic", role: .destructive) { mixer.removeMic(id) }
            } label: {
                Text("In \(strip.input)").font(.caption)
            }
            .controlSize(.small)
            .help("Choose the input, or rename or remove this mic")
        } insert: {
            Color.clear
        } switches: {
            HStack(spacing: 4) {
                mute(strip.mute) { mixer.setMute(id, $0) }
                if !mixer.usesDesk {
                    Toggle(isOn: Binding(get: { strip.inMonitor }, set: { mixer.setHeard(id, $0) })) {
                        Image(systemName: "headphones").accessibilityLabel("Monitor")
                    }
                    .toggleStyle(StripButton(tint: Color(hex: StripColor.monitor)))
                    .help("Monitor: hear this mic in your headphones. Turn it off if your interface already plays it")
                }
            }
            duck(strip.duckAudio) { mixer.setDucks(id, $0) }
        }
        .contextMenu {
            Button("Rename…") { renaming = id }
            Button("Reset to 0 dB") { mixer.setGain(id, 1) }
            Button("Remove Mic", role: .destructive) { mixer.removeMic(id) }
        }
    }

    /// Inputs this strip can move to. Its own stays listed even when the device is missing.
    private func inputs(_ id: Int, _ strip: EngineStatus.Strip) -> [Int] {
        let used = Set(mixer.mics.filter { $0.id != id }.map(\.strip.input)).union(mixer.returnInputs)
        return Set(1...max(mixer.micChannels, 1)).subtracting(used).union([strip.input]).sorted()
    }

    private var addMic: some View {
        Button { mixer.addMic() } label: {
            let layout = axis == .vertical ? AnyLayout(VStackLayout(spacing: 6)) : AnyLayout(HStackLayout(spacing: 6))
            layout {
                Image(systemName: "plus")
                Text("Mic").font(.caption)
            }
            .foregroundStyle(.secondary)
            .frame(width: axis == .vertical ? 34 : nil, height: axis == .vertical ? nil : 24)
            .frame(maxWidth: axis == .vertical ? nil : .infinity, maxHeight: axis == .vertical ? .infinity : nil)
            .contentShape(Rectangle())
            .overlay(RoundedRectangle(cornerRadius: 6).stroke(.secondary.opacity(0.4), style: StrokeStyle(dash: [4])))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Add Mic")
        .disabled(mixer.nextInput == nil)
        .help(mixer.nextInput == nil ? "Every input on this device already has a strip" : "Add another input. It starts muted")
    }

    // MARK: Music and clips

    private var music: some View {
        ChannelStrip(
            name: "Music", color: Color(hex: StripColor.music), meter: .music, levels: mixer.levels, gain: status.programmeGain,
            change: mixer.setMusicGain, reduction: (\.gainReductionDb, "Ducker")
        ) {
            Text(status.tappedProcesses == 0 ? "No players" : status.tappedProcesses == 1 ? "1 player" : "\(status.tappedProcesses) players")
                .font(.caption)
                .foregroundStyle(.secondary)
                .help(status.tappedProcesses == 0
                    ? "Start services, then play something in the room"
                    : "Every player shares this strip. Its meter is before the ducker")
        } insert: {
            if let ducking = status.ducking { InsertSlot(device: .ducker, isOn: ducking.enabled, open: $device) }
        } switches: {
            if let muted = status.programmeMute { mute(muted, change: mixer.setMusicMute) }
        }
        .contextMenu { Button("Reset to 0 dB") { mixer.setMusicGain(1) } }
    }

    @ViewBuilder
    private func clip(_ player: String, _ name: String, _ color: Color, _ clips: [String: EngineStatus.Clip]) -> some View {
        if let clip = clips[player] {
            let isBoard = player == "soundboard"
            ChannelStrip(
                name: name, color: color, meter: .clip(player), levels: mixer.levels, gain: clip.gain,
                change: { mixer.setClipGain(player, $0) }
            ) {
                Text(clip.isPlaying ? "Playing" : "Idle")
                    .font(.caption)
                    .foregroundStyle(clip.isPlaying ? .green : .secondary)
            } insert: {
                Color.clear
            } switches: {
                HStack(spacing: 4) {
                    mute(clip.mute) { mixer.setClipMute(player, $0) }
                    Button {
                        if isBoard { model.board.stopAll() } else { Task { await mixer.stopClip(player) } }
                    } label: {
                        Image(systemName: "stop.fill")
                            .font(.caption)
                            .frame(maxWidth: .infinity)
                            .frame(height: 20)
                            .background(Color(nsColor: .controlColor), in: RoundedRectangle(cornerRadius: 4))
                            .overlay(RoundedRectangle(cornerRadius: 4).stroke(.secondary.opacity(0.25)))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!clip.isPlaying)
                    .help(isBoard ? "Stop every tile" : "Stop what is playing now")
                    .accessibilityLabel("Stop \(name)")
                }
                if isBoard {
                    Text("Duck: per tile")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(height: 20)
                        .help("Each tile has its own ducking switch on the Soundboard page")
                } else {
                    duck(clip.duckAudio) { mixer.setClipDucks(player, $0) }
                }
            }
            .help(player == "ducked" ? "Voicemail and segment themes" : "")
            .contextMenu { Button("Reset to 0 dB") { mixer.setClipGain(player, 1) } }
        }
    }

    // MARK: Switches

    private func mute(_ isOn: Bool, change: @escaping (Bool) -> Void) -> some View {
        Toggle(isOn: Binding(get: { isOn }, set: change)) { Text("M").accessibilityLabel("Mute") }
            .toggleStyle(StripButton(tint: Color(hex: StripColor.mute)))
            .help(isOn ? "Unmute" : "Mute")
    }

    private func duck(_ isOn: Bool, change: @escaping (Bool) -> Void) -> some View {
        Toggle("Duck", isOn: Binding(get: { isOn }, set: change))
            .toggleStyle(StripButton(tint: Color(hex: StripColor.duck), text: .black))
            .help("Sends this strip to the ducker's sidechain, so the music drops under it")
    }
}

/// What goes on air and into recordings. It has no fader, because the maximizer sets its level.
struct MasterStrip: View {
    @ObservedObject var mixer: MixerModel
    let status: EngineStatus
    @Binding var device: MixerDevice?
    @Environment(\.stripAxis) private var axis

    var body: some View {
        if axis == .vertical { column } else { row }
    }

    @ViewBuilder
    private var insert: some View {
        if let loudness = status.loudness {
            InsertSlot(device: .maximizer, isOn: loudness.maximize, open: $device)
        } else {
            Color.clear
        }
    }

    private var row: some View {
        RowFrame(name: "Master", color: nil) {
            insert
        } level: {
            LevelScale().frame(height: 12)
            LevelMeter(levels: mixer.levels, meter: .master, label: "Master").frame(height: 16)
            ReductionMeter(levels: mixer.levels, value: \.limited, label: "Limiter", fullScale: 12).frame(height: 5)
        } controls: {
            PeakReadout(levels: mixer.levels, meter: .master, label: "Master")
            LoudnessReadout(levels: mixer.levels).frame(height: 20)
        }
    }

    private var column: some View {
        StripFrame(name: "Master", color: nil, width: 96) {
            Text(mixer.usesDesk ? returnLabel : "Air + Rec")
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .frame(height: 20)
                .help(mixer.usesDesk ? "The hardware mixer's mix, which goes on air and into recordings" : "What goes on air and into recordings")
            insert.frame(height: 20)
            PeakReadout(levels: mixer.levels, meter: .master, label: "Master")
            HStack(spacing: 4) {
                LevelScale().frame(width: 18)
                LevelMeter(levels: mixer.levels, meter: .master, label: "Master").frame(width: 22)
                ReductionMeter(levels: mixer.levels, value: \.limited, label: "Limiter", fullScale: 12).frame(width: 6)
            }
            .frame(minHeight: 150, maxHeight: .infinity)
            LoudnessReadout(levels: mixer.levels).frame(height: 44)
        }
    }

    private var returnLabel: String {
        let first = status.deskReturn ?? 0
        return first > 0 ? "In \(first)–\(first + 1)" : "No input"
    }
}

private struct LoudnessReadout: View {
    @ObservedObject var levels: MixerLevels
    @Environment(\.stripAxis) private var axis

    var body: some View {
        let lufs = levels.now.airLufs ?? EngineLevels.silent
        let layout = axis == .vertical
            ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 4))
        layout {
            Text(lufs < -60 ? "—" : String(format: "%.1f", lufs)).font(.title3.monospacedDigit().weight(.medium))
            Text("LUFS-S").font(.caption2).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
        .help("Short-term loudness, over the last 3 seconds. Music on streaming services is about -14 LUFS")
    }
}
