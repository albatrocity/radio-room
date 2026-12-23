import SwiftUI

/// The console: transport on top, a strip for each source, the master, and the open insert below.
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
                    Button("Start Mixer") { Task { await model.startMixer() } }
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
            TransportBar(mixer: mixer, status: status) { showsSetup = true }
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
        VStack(spacing: 8) {
            problemList(problems)
            HStack(spacing: 0) {
                ChannelStrips(mixer: mixer, status: status, device: device)
                Spacer(minLength: 8)
                MasterStrip(mixer: mixer, status: status, device: device)
            }
            .frame(minHeight: 340, idealHeight: 340, maxHeight: 640)
            DevicePanel(mixer: mixer, status: status, device: device)
        }
        .padding(8)
    }

    /// Too narrow for columns, such as beside the room. The master stays in view.
    private func rows(_ status: EngineStatus, _ problems: [MixerProblem]) -> some View {
        VStack(spacing: 0) {
            ScrollViewReader { page in
                ScrollView(.vertical) {
                    VStack(spacing: 8) {
                        problemList(problems)
                        ChannelStrips(mixer: mixer, status: status, device: device)
                        DevicePanel(mixer: mixer, status: status, device: device).id("device")
                    }
                    .padding(8)
                }
                // It opens below the rows, often out of sight.
                .onChange(of: openDevice) { withAnimation { page.scrollTo("device", anchor: .bottom) } }
            }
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
