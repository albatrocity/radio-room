import SwiftUI

/// What is set once per rig: devices, buffer, and the hardware mixer.
struct MixerSetup: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var mixer: MixerModel

    static let deskNote = "Music and clips go out to the mixer. Only what comes back is broadcast and recorded. Mic strips are sidechain inputs only."

    var body: some View {
        VStack(spacing: 0) {
            Form {
                if let status = mixer.status {
                    Section { AudioDeviceFields(mixer: mixer, status: status) } header: {
                        Text("Audio Devices")
                    } footer: {
                        if mixer.routingIsFixed {
                            Footnote("The buffer and hardware mixer stay as they are while you are on air or recording.")
                        } else if mixer.usesDesk {
                            Footnote(Self.deskNote)
                        }
                    }
                }
            }
            .formStyle(.grouped)
            HStack {
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            .padding()
        }
        .frame(width: 480, height: 400)
    }
}

/// The devices, for the mixer's own sheet and for Setup.
struct AudioDeviceFields: View {
    @ObservedObject var mixer: MixerModel
    let status: EngineStatus

    var body: some View {
        if status.desk != nil {
            Toggle("Use a hardware mixer", isOn: Binding(get: { mixer.usesDesk }, set: { mixer.setDesk($0) }))
                .disabled(mixer.routingIsFixed)
        }
        if mixer.usesDesk {
            Group {
                DevicePicker(
                    title: "Interface", chosen: status.deskInterface ?? "", devices: mixer.deskInterfaces,
                    none: "Choose…", choose: mixer.setDeskInterface
                )
                PairPicker(title: "Music goes out on", kind: "Outputs", first: status.deskOutput ?? 1, pairs: mixer.deskOutputs, choose: mixer.setDeskOutput)
                PairPicker(title: "Mix comes back on", kind: "Inputs", first: status.deskReturn ?? 0, pairs: mixer.deskReturns, choose: mixer.setDeskReturn)
            }
            .disabled(mixer.routingIsFixed)
        } else {
            DevicePicker(title: "Headphones", chosen: status.monitor, devices: mixer.outputs, choose: mixer.setMonitor)
            DevicePicker(title: "Mic interface", chosen: status.mic, devices: mixer.inputs, choose: mixer.setMic)
        }
        if let frames = status.bufferFrames {
            Picker("Buffer", selection: Binding(get: { frames }, set: { mixer.setBuffer($0) })) {
                ForEach(MixerModel.bufferSizes, id: \.self) { Text("\($0) samples").tag($0) }
            }
            .disabled(mixer.routingIsFixed)
            .help("Smaller means less delay, and more risk of dropouts")
            if status.running, let used = status.bufferInUse, used > 0, used != frames {
                Text("This device is using \(used) samples.").foregroundStyle(.secondary)
            }
        }
        if status.running, let ms = status.latencyMs {
            LabeledContent(mixer.usesDesk ? "Delay through the Mac" : "Delay in headphones", value: String(format: "%.1f ms", ms))
                .help("What macOS reports for these devices")
        }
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
