import SwiftUI

/// The console: the devices in use on top, a strip for each source, the master, and the open insert below.
struct MixerView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    @AppStorage("mixerDevice") private var openDevice = MixerDevice.ducker.rawValue
    @State private var showsSetup = false

    private var device: Binding<MixerDevice?> {
        Binding(get: { MixerDevice(rawValue: openDevice) }, set: { openDevice = $0?.rawValue ?? "" })
    }

    var body: some View {
        Group {
            if let status = mixer.status {
                console(status)
            } else {
                ContentUnavailableView {
                    Label("The mixer is not running", systemImage: "slider.vertical.3")
                } description: {
                    Text("Start it to set up your mic and headphones.")
                } actions: {
                    Button("Start Services") { Task { await model.startServices() } }
                        .disabled(model.busy)
                }
            }
        }
        .task { await mixer.watch() }
        .sheet(isPresented: $showsSetup) { MixerSetup(mixer: mixer) }
    }

    private func console(_ status: EngineStatus) -> some View {
        let problems = mixer.problems(recordingSpace: model.recordingSpace)
        return VStack(spacing: 0) {
            MixerHeader(mixer: mixer, status: status) { showsSetup = true }
            Divider()
            GeometryReader { geo in
                if geo.size.width >= ChannelStrips.columnsWidth(status, mics: mixer.mics.count) {
                    // Tall windows give the faders more travel. Short ones scroll.
                    ViewThatFits(in: .vertical) {
                        columns(status, problems)
                        ScrollView(.vertical) { columns(status, problems) }
                    }
                } else {
                    rows(status, problems)
                }
            }
        }
    }

    private func columns(_ status: EngineStatus, _ problems: [MixerProblem]) -> some View {
        VStack(spacing: 0) {
            VStack(spacing: 8) {
                problemList(problems)
                HStack(spacing: 0) {
                    ChannelStrips(mixer: mixer, status: status, device: device)
                    Spacer(minLength: 8)
                    MasterStrip(mixer: mixer, status: status, device: device)
                }
                .frame(minHeight: 340, idealHeight: 340, maxHeight: 640)
            }
            .padding(8)
            DevicePanel(mixer: mixer, status: status, device: device)
        }
    }

    /// Too narrow for columns, such as beside the room. The open insert and the master stay in view.
    private func rows(_ status: EngineStatus, _ problems: [MixerProblem]) -> some View {
        VStack(spacing: 0) {
            ScrollView(.vertical) {
                VStack(spacing: 8) {
                    problemList(problems)
                    ChannelStrips(mixer: mixer, status: status, device: device)
                }
                .padding(8)
            }
            DevicePanel(mixer: mixer, status: status, device: device)
            Divider()
            MasterStrip(mixer: mixer, status: status, device: device)
                .padding(.horizontal, 8)
                .padding(.vertical, 6)
        }
        .environment(\.stripAxis, .horizontal)
    }

    @ViewBuilder
    private func problemList(_ problems: [MixerProblem]) -> some View {
        if !problems.isEmpty { ProblemList(problems: problems) { showsSetup = true } }
    }
}

/// The devices in use, and the way to change them.
private struct MixerHeader: View {
    @ObservedObject var mixer: MixerModel
    let status: EngineStatus
    let openSetup: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Text(devices)
                .font(.callout)
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
            Spacer(minLength: 0)
            Button("Setup…", systemImage: "gearshape", action: openSetup)
                .controlSize(.small)
                .help("Audio devices, buffer, hardware mixer, station, and recording folder")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(.bar)
    }

    /// Such as "Scarlett 4i4 · 128 · 5.3 ms".
    private var devices: String {
        guard status.running else { return "Audio stopped" }
        var parts = [mixer.usesDesk ? mixer.deskDevice?.name ?? "No interface" : status.monitorDevice ?? "No headphones"]
        if let used = status.bufferInUse ?? status.bufferFrames { parts.append("\(used)") }
        if let ms = status.latencyMs { parts.append(String(format: "%.1f ms", ms)) }
        return parts.joined(separator: " · ")
    }
}
