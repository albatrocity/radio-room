import SwiftUI

/// The top of the Mixer page: on air, recording, and the devices in use.
struct TransportBar: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    let status: EngineStatus
    let openSetup: () -> Void
    @State private var confirmingEnd = false

    private var broadcast: EngineStatus.Broadcast? { status.broadcast }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                if let broadcast { air(broadcast) }
                record
                Spacer(minLength: 0)
                ViewThatFits(in: .horizontal) {
                    setup(engineLabel)
                    setup(nil)
                }
            }
            if let broadcast, broadcast.isOn {
                HStack(spacing: 12) {
                    OnAirLabel(broadcast: broadcast)
                    Label(broadcast.listeners.map(String.init) ?? "—", systemImage: "person.2.fill")
                        .monospacedDigit()
                        .help("Listeners")
                        .accessibilityLabel("Listeners")
                        .accessibilityValue(broadcast.listeners.map(String.init) ?? "Not known")
                    Label(broadcast.title.ifEmpty("No title sent yet"), systemImage: "music.note")
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .foregroundStyle(.secondary)
                        .help("The title listeners see")
                }
                .font(.callout)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.bar)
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
    private func air(_ broadcast: EngineStatus.Broadcast) -> some View {
        if broadcast.isOn {
            Button("End Broadcast…", systemImage: "stop.fill") { confirmingEnd = true }
        } else {
            Button(model.goingLive ? "Connecting…" : "Go Live", systemImage: "dot.radiowaves.left.and.right") {
                Task { await model.goLive() }
            }
            .buttonStyle(.borderedProminent)
            .tint(.red)
            .disabled(model.goingLive || model.busy || !status.running)
            .help("Goes on air, and starts a recording")
        }
    }

    private var record: some View {
        let recording = status.recording
        return Button { Task { await model.toggleRecording() } } label: {
            Label(
                recording.active ? RecordingSpace.clock(recording.seconds) : "Record",
                systemImage: recording.active ? "stop.fill" : "record.circle.fill"
            )
            .monospacedDigit()
            .foregroundStyle(recording.active ? .red : .primary)
        }
        .disabled(!recording.active && !status.running)
        .help(recording.active ? "Stop recording" : "Record the master")
        .accessibilityLabel(recording.active ? "Stop Recording" : "Record")
    }

    private func setup(_ label: String?) -> some View {
        Button(action: openSetup) {
            HStack(spacing: 6) {
                if let label { Text(label).monospacedDigit().lineLimit(1) }
                Image(systemName: "gearshape")
            }
        }
        .help("Audio devices, buffer, hardware mixer, station, and recording folder")
        .accessibilityLabel("Mixer Setup")
        .accessibilityValue(label ?? "")
    }

    /// Such as "Scarlett 4i4 · 128 · 5.3 ms".
    private var engineLabel: String {
        guard status.running else { return "Audio stopped" }
        var parts = [mixer.usesDesk ? mixer.deskDevice?.name ?? "No interface" : status.monitorDevice ?? "No headphones"]
        if let used = status.bufferInUse ?? status.bufferFrames { parts.append("\(used)") }
        if let ms = status.latencyMs { parts.append(String(format: "%.1f ms", ms)) }
        return parts.joined(separator: " · ")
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

struct StationSheet: View {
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
