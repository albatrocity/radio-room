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
            .safeAreaInset(edge: .bottom) {
                SidebarNowPlaying()
            }
            .navigationSplitViewColumnWidth(min: 180, ideal: 210, max: 260)
        } detail: {
            HSplitView {
                page
                    .frame(minWidth: 420, maxWidth: .infinity, maxHeight: .infinity)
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

/// The current track, in view on every page.
private struct SidebarNowPlaying: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Now Playing").font(.caption).foregroundStyle(.secondary)
            Text(model.nowPlaying.title.ifEmpty("Nothing playing"))
                .font(.callout.weight(.medium))
                .lineLimit(2)
            if !model.nowPlaying.artist.isEmpty {
                Text(model.nowPlaying.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
    }
}
