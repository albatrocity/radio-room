import SwiftUI

/// Go Live and Record, on the toolbar of every page. Each button is also its own status light.
struct ShowControls: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    @State private var showsBroadcast = false
    @State private var overRecord = false

    private var ready: Bool { mixer.status?.running == true }

    var body: some View {
        HStack(spacing: 8) {
            air
            HStack(spacing: 0) {
                record
                RecordingMenu(recording: mixer.status?.recording)
            }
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
    private var air: some View {
        if let broadcast = mixer.status?.broadcast, broadcast.isOn {
            let live = broadcast.state == .live
            Button { showsBroadcast.toggle() } label: {
                HStack(spacing: 6) {
                    Image(systemName: live ? "dot.radiowaves.left.and.right" : "exclamationmark.triangle.fill")
                    if live {
                        Text("On Air")
                        RunningClock(seconds: broadcast.seconds)
                    } else {
                        Text("Reconnecting…")
                    }
                }
            }
            .buttonStyle(StatusButtonStyle(fill: live ? StatusButtonStyle.red : Color(hex: StripColor.duck), text: live ? .white : .black))
            .help(broadcast.problems.first ?? "Listeners, the current title, and End Broadcast")
            .popover(isPresented: $showsBroadcast, arrowEdge: .bottom) {
                BroadcastPopover(mixer: mixer, broadcast: broadcast) { showsBroadcast = false }
            }
        } else {
            Button { Task { await model.goLive() } } label: {
                Label(model.goingLive ? "Connecting…" : "Go Live", systemImage: "dot.radiowaves.left.and.right")
            }
            .buttonStyle(StatusButtonStyle())
            .disabled(model.goingLive || model.busy || !ready)
            .help(ready ? "Go on air, and start a recording" : "Start the services first")
        }
    }

    private var record: some View {
        let recording = mixer.status?.recording
        let active = recording?.active == true
        return Button { Task { await model.toggleRecording() } } label: {
            HStack(spacing: 6) {
                Image(systemName: !active ? "record.circle" : overRecord ? "stop.fill" : "record.circle.fill")
                    .foregroundStyle(StatusButtonStyle.red)
                    .frame(width: 16)
                Text(active ? "Rec" : "Record")
                if active { RunningClock(seconds: recording?.seconds ?? 0) }
            }
        }
        // Quieter than On Air, which is the one that listeners hear.
        .buttonStyle(StatusButtonStyle(fill: active ? StatusButtonStyle.red.opacity(0.22) : nil))
        .onHover { overRecord = $0 }
        .disabled(!active && !ready)
        .help(active ? "Recording. Click to stop" : ready ? "Record the master" : "Start the services first")
        .accessibilityLabel(active ? "Stop Recording" : "Record")
    }
}

/// Where recordings go, next to the button that makes them.
private struct RecordingMenu: View {
    @EnvironmentObject var model: AppModel
    let recording: EngineStatus.Recording?

    var body: some View {
        Menu {
            Button("Open Recordings Folder") { model.openRecordingFolder() }
            if let file = recording?.file {
                Button(recording?.active == true ? "Show This Recording in Finder" : "Show Last Recording in Finder") {
                    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: file)])
                }
            }
            Section("Saves in \((model.config.recordingFolder as NSString).abbreviatingWithTildeInPath)") {
                Button("Change Folder…") { model.chooseRecordingFolder() }.disabled(recording?.active == true)
            }
        } label: {
            Image(systemName: "chevron.down")
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(.secondary)
                .frame(width: 18, height: 26)
                .contentShape(Rectangle())
                .accessibilityLabel("Recordings")
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Open the recordings folder, or change it")
    }
}

/// What listeners get, and the way off air. Opening it is the second step that stops a stray click ending a show.
private struct BroadcastPopover: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    let broadcast: EngineStatus.Broadcast
    let close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(broadcast.problems, id: \.self) { Warning($0) }
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 6) {
                row("Listeners", broadcast.listeners.map(String.init) ?? "Not known")
                row("Title", broadcast.title.ifEmpty("None sent yet"))
            }
            Divider()
            Button("End Broadcast", role: .destructive) {
                close()
                Task { await model.endBroadcast() }
            }
            .controlSize(.large)
            Footnote("The room stays open" + (mixer.isRecording ? ", and the recording continues until you stop it." : "."))
        }
        .padding(16)
        .frame(width: 300, alignment: .leading)
    }

    private func row(_ name: String, _ value: String) -> some View {
        GridRow {
            Text(name).foregroundStyle(.secondary)
            Text(value).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Counts on between answers from the engine, which come every two seconds.
private struct RunningClock: View {
    let seconds: TimeInterval
    @State private var start = Date()

    var body: some View {
        TimelineView(.periodic(from: start, by: 1)) { now in
            Text(RecordingSpace.clock(max(now.date.timeIntervalSince(start), 0))).monospacedDigit()
        }
        .onAppear { start = Date(timeIntervalSinceNow: -seconds) }
        .onChange(of: seconds) {
            // An answer is a little old when it arrives. Following each one would make the clock stutter.
            let next = Date(timeIntervalSinceNow: -seconds)
            if abs(next.timeIntervalSince(start)) > 1.5 { start = next }
        }
    }
}

private struct StatusButtonStyle: ButtonStyle {
    static let red = Color(hex: "#C8362F")

    var fill: Color?
    var text: Color = .primary
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .labelStyle(.titleAndIcon)
            .font(.callout.weight(.medium))
            .foregroundStyle(text)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 10)
            .frame(height: 26)
            .background(fill ?? Color.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 6))
            .contentShape(RoundedRectangle(cornerRadius: 6))
            .opacity(isEnabled ? (configuration.isPressed ? 0.7 : 1) : 0.4)
    }
}
