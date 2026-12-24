import SwiftUI

/// Hear everything once before the show. On a page, not in a sheet, so that the room and its queue stay in reach.
struct SoundCheckSection: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel
    @ObservedObject var check: SoundCheck
    @State private var showsSetup = false

    var body: some View {
        Section {
            if let status = mixer.status {
                ForEach(items(status)) { item in row(item) }
            } else {
                HStack {
                    Text("The mixer is not running.").foregroundStyle(.secondary)
                    Spacer()
                    Button("Start Services") { Task { await model.startServices() } }.disabled(model.busy)
                }
            }
        } header: {
            HStack {
                Text("Sound Check")
                Spacer()
                Button("Start Over") { check.reset() }.font(.callout.weight(.regular)).controlSize(.small)
            }
        } footer: {
            if let status = mixer.status, SoundCheck.isReady(items(status), station: model.config.stationAddress) {
                Footnote("Everything was heard. Record makes a rehearsal that nobody else hears. Go Live puts you on air.")
            }
        }
        .task { await mixer.watch() }
        .onReceive(mixer.levels.$now) { levels in
            if let status = mixer.status { check.hear(levels, status: status, source: model.playingSource) }
        }
        .sheet(isPresented: $showsSetup) { MixerSetup(mixer: mixer) }
    }

    private func items(_ status: EngineStatus) -> [SoundCheckItem] {
        check.items(status, enabled: model.enabledSources, playing: model.playingSource, station: model.config.stationAddress)
    }

    private func row(_ item: SoundCheckItem) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            icon(item.state).frame(width: 18)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.label)
                Text(item.detail)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
            Spacer(minLength: 8)
            actions(item).controlSize(.small)
        }
    }

    @ViewBuilder
    private func icon(_ state: SoundCheckItem.State) -> some View {
        switch state {
        case .done: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green).accessibilityLabel("Done")
        case .todo: Image(systemName: "circle").foregroundStyle(.secondary).accessibilityLabel("Not checked yet")
        case .problem: Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange).accessibilityLabel("Needs attention")
        }
    }

    @ViewBuilder
    private func actions(_ item: SoundCheckItem) -> some View {
        switch item.id {
        case .headphones: headphones(item)
        case .music(let source):
            if item.state == .problem, mixer.status?.programmeMute == true {
                Button("Unmute") { mixer.setMusicMute(false) }
            } else if item.state == .problem {
                PrivacyLink(pane: PrivacyLink.systemAudio)
            } else if item.state != .done, model.playingSource == source {
                meter(.music, item.label)
            }
        case .mic(let id):
            if mixer.status?.strips[id].mute == true {
                Button("Unmute") { mixer.setMute(id, false) }
            } else if item.state == .problem {
                if mixer.status?.micPermission == .denied { PrivacyLink(pane: PrivacyLink.microphone) } else { setup }
            } else {
                meter(.mic(id), item.label)
            }
        case .noMic: setup
        case .station: station
        }
    }

    @ViewBuilder
    private func headphones(_ item: SoundCheckItem) -> some View {
        if check.headphones == .asked {
            Button("No") { check.headphones = .silent }
            Button("Yes") { check.headphones = .heard }
        } else {
            if item.state == .problem {
                if mixer.status?.clips?["speech"]?.mute == true {
                    Button("Unmute") { mixer.setClipMute("speech", false) }
                } else {
                    setup
                }
            }
            Button(check.headphones == .untried ? "Play Sound" : "Play Again") { Task { await model.playTestSound() } }
                .disabled(mixer.isOnAir || check.headphones == .playing || mixer.status?.running != true)
                .help(mixer.isOnAir ? "Listeners would hear it" : "Plays two short notes")
        }
    }

    @ViewBuilder
    private var station: some View {
        if model.station == nil {
            Button("Set Up…") { model.editingStation = true }
        } else {
            if case .refused = check.login { Button("Change…") { model.editingStation = true } }
            Button("Test Login") { Task { await model.checkStation() } }
                .disabled(mixer.isOnAir || check.login == .trying)
                .help("Tries the password without going on air")
        }
    }

    private var setup: some View { Button("Audio Setup…") { showsSetup = true } }

    private func meter(_ meter: MeterID, _ label: String) -> some View {
        LevelMeter(levels: mixer.levels, meter: meter, label: label)
            .environment(\.stripAxis, .horizontal)
            .frame(width: 110, height: 8)
    }
}
