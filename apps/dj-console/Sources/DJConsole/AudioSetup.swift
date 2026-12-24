import SwiftUI

/// The Audio step of Setup: what you hear with, what you speak into, and where the show is sent.
struct AudioStep: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    @State private var editingStation = false

    var body: some View {
        Group {
            if let status = mixer.status {
                let problems = mixer.problems(recordingSpace: model.recordingSpace)
                if !problems.isEmpty {
                    Section { ProblemList(problems: problems) }
                }
                Section {
                    AudioDeviceFields(mixer: mixer, status: status)
                } header: {
                    Text(mixer.usesDesk ? "Hardware Mixer" : "Headphones and Interface")
                } footer: {
                    if mixer.usesDesk { Footnote(MixerSetup.deskNote) }
                }
                Section {
                    ForEach(mixer.mics, id: \.id) { MicRow(mixer: mixer, id: $0.id, strip: $0.strip) }
                    Button("Add Microphone") { mixer.addMic() }.disabled(mixer.nextInput == nil)
                } header: {
                    Text("Microphones")
                } footer: {
                    Footnote(mixer.mics.isEmpty
                        ? "macOS asks for permission when you add the first one."
                        : "New mics start muted. Turn one on and speak: its meter should move.")
                }
            } else {
                Section {
                    HStack {
                        if model.busy { ProgressView().controlSize(.small) }
                        Text(model.busy ? "Starting the mixer…" : "The mixer is not running.").foregroundStyle(.secondary)
                        Spacer()
                        Button("Start Mixer") { Task { await model.startMixer() } }.disabled(model.busy)
                    }
                }
            }
            Section {
                LabeledContent("Shoutcast") {
                    HStack {
                        Text(model.config.stationAddress.ifEmpty("Not set up")).foregroundStyle(.secondary)
                        Button(model.station == nil ? "Set Up…" : "Change…") { editingStation = true }
                            .disabled(mixer.isOnAir || model.goingLive)
                    }
                }
            } header: {
                Text("Station")
            } footer: {
                Footnote("Needed only to broadcast. You can rehearse without it, and add it later in Settings.")
            }
        }
        .task {
            await model.startMixer()
            await mixer.watch()
        }
        .sheet(isPresented: $editingStation) { StationSheet(address: model.config.stationAddress) }
    }
}

private struct MicRow: View {
    @ObservedObject var mixer: MixerModel
    let id: Int
    let strip: EngineStatus.Strip

    var body: some View {
        HStack(spacing: 10) {
            Toggle(isOn: Binding(get: { !strip.mute }, set: { mixer.setMute(id, !$0) })) { Text(strip.title) }
                .toggleStyle(.switch)
                .controlSize(.small)
                .labelsHidden()
                .help(strip.mute ? "Muted" : "On")
            Text(strip.title)
            Spacer(minLength: 8)
            LevelMeter(levels: mixer.levels, meter: .mic(id), label: strip.title)
                .environment(\.stripAxis, .horizontal)
                .frame(width: 130, height: 8)
                .opacity(strip.mute ? 0.4 : 1)
            Picker("Input", selection: Binding(get: { strip.input }, set: { mixer.setInput(id, $0) })) {
                ForEach(mixer.inputs(for: id), id: \.self) { Text("Input \($0)").tag($0) }
            }
            .labelsHidden()
            .fixedSize()
            Button("Remove \(strip.title)", systemImage: "minus.circle") { mixer.removeMic(id) }
                .labelStyle(.iconOnly)
                .buttonStyle(.borderless)
        }
    }
}
