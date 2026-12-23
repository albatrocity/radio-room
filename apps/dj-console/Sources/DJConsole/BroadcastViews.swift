import SwiftUI

/// The top of the Mixer page: going live, and how it is going.
struct OnAirSection: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    let broadcast: EngineStatus.Broadcast
    @State private var confirmingEnd = false

    var body: some View {
        Section {
            LabeledContent {
                button
            } label: {
                if broadcast.isOn {
                    OnAirLabel(broadcast: broadcast)
                } else {
                    Text(model.goingLive ? "Connecting…" : "Off air")
                }
            }
            ForEach(broadcast.problems, id: \.self) { Warning($0) }
            if broadcast.isOn {
                LabeledContent("Listeners", value: broadcast.listeners.map(String.init) ?? "—")
                LabeledContent("Title sent", value: broadcast.title.ifEmpty("None yet"))
            }
            LabeledContent("Station") {
                HStack {
                    Text(model.config.stationAddress.ifEmpty("Not set up")).foregroundStyle(.secondary)
                    Button(model.station == nil ? "Set Up…" : "Change…") { model.editingStation = true }
                        .disabled(broadcast.isOn || model.goingLive)
                }
            }
        } header: {
            Text("On Air")
        } footer: {
            if !broadcast.isOn { Footnote("Going live also starts a recording.") }
        }
        .confirmationDialog("End the broadcast?", isPresented: $confirmingEnd) {
            Button("End Broadcast", role: .destructive) { Task { await model.endBroadcast() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Listeners will hear nothing more. The room stays open"
                + (mixer.isRecording ? ", and the recording continues until you stop it." : "."))
        }
        .confirmationDialog(
            "Go live anyway?",
            isPresented: Binding(get: { model.busyStation != nil }, set: { if !$0 { model.busyStation = nil } }),
            presenting: model.busyStation
        ) { _ in
            Button("Go Live Anyway", role: .destructive) { Task { await model.goLive(force: true) } }
            Button("Cancel", role: .cancel) {}
        } message: { why in
            Text(why.prefix(1).uppercased() + why.dropFirst() + ". The station may refuse, or you could interrupt their show.")
        }
        .sheet(isPresented: $model.editingStation) { StationSheet(address: model.config.stationAddress) }
    }

    @ViewBuilder
    private var button: some View {
        if broadcast.isOn {
            Button("End Broadcast…", systemImage: "stop.fill") { confirmingEnd = true }
        } else {
            Button("Go Live", systemImage: "dot.radiowaves.left.and.right") { Task { await model.goLive() } }
                .buttonStyle(.borderedProminent)
                .tint(.red)
                .disabled(model.goingLive || model.busy || mixer.status?.running != true)
        }
    }
}

/// Red while listeners can hear the show, orange while they cannot.
struct OnAirLabel: View {
    let broadcast: EngineStatus.Broadcast

    var body: some View {
        Label(
            broadcast.state == .live ? "On air \(RecordingSpace.clock(broadcast.seconds))" : "Reconnecting…",
            systemImage: broadcast.state == .live ? "dot.radiowaves.left.and.right" : "exclamationmark.triangle.fill"
        )
        .monospacedDigit()
        .foregroundStyle(broadcast.state == .live ? .red : .orange)
    }
}

private struct StationSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State var address: String
    @State private var password = ""
    @State private var hasPassword = false
    @State private var error = ""

    private var station: StationAddress? { StationAddress(address) }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section {
                    TextField("Address", text: $address, prompt: Text("radio.example.com:8000"))
                    SecureField("Password", text: $password, prompt: Text(hasPassword ? "Saved" : "Source password"))
                } header: {
                    Text("Shoutcast Station")
                } footer: {
                    Footnote("The server, port, and source password of your Shoutcast station. The password is kept in this Mac's Keychain.")
                }
                if !error.isEmpty { Warning(error) }
            }
            .formStyle(.grouped)
            HStack {
                Spacer()
                Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Save", action: save)
                    .keyboardShortcut(.defaultAction)
                    .disabled(station == nil || (password.isEmpty && !hasPassword))
            }
            .padding()
        }
        .frame(width: 460, height: 270)
        .task(id: station) {
            // Another station has another password.
            hasPassword = station.flatMap { try? model.passwords.password(for: $0) } != nil
        }
    }

    private func save() {
        guard let station else { return }
        do {
            try model.saveStation(station, password: password)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
