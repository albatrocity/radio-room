import SwiftUI

/// The window during a show: pages on the left, the chosen page, and the room beside it when wanted.
struct ConsoleView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationSplitView {
            List(selection: pageSelection) {
                ForEach(ConsolePage.allCases) { page in
                    Label(page.title, systemImage: page.symbol)
                        .badge(page == .checks ? model.failingChecks.count : 0)
                        .tag(page)
                }
            }
            .navigationSplitViewColumnWidth(min: 180, ideal: 210, max: 260)
        } detail: {
            VStack(spacing: 0) {
                HSplitView {
                    page
                        // Beside the room, as narrow as the mixer's rows and three knobs of an insert allow.
                        .frame(minWidth: model.config.showRoomView ? 350 : 420, maxWidth: .infinity, maxHeight: .infinity)
                        .layoutPriority(1)
                    if model.config.showRoomView, let url = model.roomURL {
                        RoomWebView(
                            url: url,
                            cookies: model.cookiesForWebView(),
                            userId: model.config.platformUserId,
                            username: model.config.platformUserName
                        )
                        .frame(minWidth: 380, idealWidth: 520, maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .messageBar()
                Divider()
                PlaybackBar()
            }
            .navigationTitle(model.config.lastRoomTitle.ifEmpty("Listening Room"))
            .navigationSubtitle(model.bridgeLink.title)
            .toolbar { toolbar }
        }
        .task {
            await model.refreshCurrentRoom()
        }
        .deleteRoomConfirmation()
    }

    @ViewBuilder
    private var page: some View {
        switch model.page {
        case .mixer: MixerView(mixer: model.mixer)
        case .soundboard: BoardView(board: model.board)
        case .checks: ChecksView()
        }
    }

    private var pageSelection: Binding<ConsolePage?> {
        Binding(get: { model.page }, set: { if let page = $0 { model.page = page } })
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        // The room's name is the window's title, on the left. Everything else is on the right.
        ToolbarItem(placement: .primaryAction) { ServicesButton(mixer: model.mixer) }
        ToolbarItem(placement: .primaryAction) { ShowControls(mixer: model.mixer).padding(.horizontal, 8) }
        ToolbarItemGroup(placement: .primaryAction) {
            Menu {
                RoomMenuItems()
            } label: {
                Label("Room", systemImage: "ellipsis.circle")
            }
            Toggle(isOn: Binding(
                get: { model.config.showRoomView },
                set: { model.setShowRoomView($0) }
            )) {
                Label("Room View", systemImage: "sidebar.right")
            }
            .help("Show the room here. This Mac joins it as a listener while the view is open.")
        }
    }
}

/// Shows while something that a show needs is down, whichever way it was started.
private struct ServicesButton: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var mixer: MixerModel

    var body: some View {
        if model.busy {
            ProgressView().controlSize(.small)
        } else if let title = AppModel.serviceAction(
            bridge: model.bridgeLink, engineRuns: mixer.status != nil, libraryDown: model.libraryDown
        ) {
            Button(title) { Task { await model.startServices() } }
        }
    }
}

struct RoomMenuItems: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        Toggle("Listed in Lobby", isOn: Binding(
            get: { model.roomPublic },
            set: { value in Task { await model.setRoomPublic(value) } }
        ))
        Divider()
        if let url = model.roomURL {
            Link("Open in Browser", destination: url)
        }
        Button("Copy Room ID") {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(model.config.lastRoomId, forType: .string)
        }
        Button("Link Bridge Again") {
            Task { await model.startServices() }
        }
        .disabled(model.busy)
        Button("Reconnect Spotify") { Task { await model.reconnectSpotify() } }
            .disabled(!model.canReconnectSpotify)
        Divider()
        Button("Switch Room…") { model.openSetup(.room) }
        Button("Delete Room…", role: .destructive) {
            model.confirmDeleteRoomId = model.config.lastRoomId
        }
        .disabled(model.busy)
    }
}

/// The current track and the room's queue controls. In view on every page, with the sidebar hidden too.
private struct PlaybackBar: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        HStack(spacing: 12) {
            if let playback = model.playback { transport(playback) }
            VStack(alignment: .leading, spacing: 1) {
                Text(model.nowPlaying.title.ifEmpty("Nothing playing")).font(.callout.weight(.medium))
                if !model.nowPlaying.artist.isEmpty {
                    Text(model.nowPlaying.artist).font(.caption).foregroundStyle(.secondary)
                }
            }
            .lineLimit(1)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Now playing")
            .accessibilityValue("\(model.nowPlaying.title.ifEmpty("Nothing")) \(model.nowPlaying.artist)")
            .layoutPriority(1)
            Spacer(minLength: 12)
            if let playback = model.playback { queue(playback) }
        }
        .padding(.horizontal, 12)
        .frame(height: 44)
        .background(.bar)
    }

    private func transport(_ playback: RoomPlayback) -> some View {
        HStack(spacing: 6) {
            Button { Task { await model.togglePlayback() } } label: {
                symbol(playback.isPlaying ? "pause.fill" : "play.fill")
            }
            .disabled(!playback.canToggle)
            .help(playback.isPlaying ? "Pause (⇧⌘P)" : "Play (⇧⌘P)")
            .accessibilityLabel(playback.isPlaying ? "Pause" : "Play")
            Button { Task { await model.skipTrack() } } label: { symbol("forward.fill") }
                .disabled(playback.queued == 0)
                .help(playback.queued == 0 ? "The queue is empty" : "Skip to \(playback.next) (⇧⌘→)")
                .accessibilityLabel("Skip")
        }
        .controlSize(.large)
        .disabled(model.controllingPlayback)
    }

    private func queue(_ playback: RoomPlayback) -> some View {
        HStack(spacing: 12) {
            Text(playback.queued == 0 ? "Queue is empty" : "Next: \(playback.next)")
                .font(.callout)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .help(playback.next)
            Toggle("Auto-advance", isOn: Binding(
                get: { playback.autoAdvance },
                set: { on in Task { await model.setAutoAdvance(on) } }
            ))
            .toggleStyle(.checkbox)
            .fixedSize()
            .help("When off, the next queued track does not start by itself")
            .disabled(model.controllingPlayback)
        }
    }

    private func symbol(_ name: String) -> some View {
        Image(systemName: name).frame(width: 24)
    }
}
