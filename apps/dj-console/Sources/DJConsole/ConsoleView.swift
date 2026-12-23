import SwiftUI

/// The window during a show: pages on the left, the chosen page, and the room beside it when wanted.
struct ConsoleView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationSplitView {
            List(selection: pageSelection) {
                ForEach(ConsolePage.pages(for: model.config.mode)) { page in
                    Label(page.title, systemImage: page.symbol)
                        .badge(page == .checks ? model.failingChecks.count : 0)
                        .tag(page)
                }
            }
            .safeAreaInset(edge: .bottom) {
                if model.page != .show { SidebarNowPlaying() }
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
        case .show: ShowView()
        case .soundboard:
            if model.config.mode == .simple { BoardView(board: model.board) } else { SoundboardView() }
        case .mixer: MixerView(mixer: model.mixer)
        case .ducking: DuckingView()
        case .checks: ChecksView()
        }
    }

    private var pageSelection: Binding<ConsolePage?> {
        Binding(get: { model.page }, set: { if let page = $0 { model.page = page } })
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .navigation) {
            OnAirBadge(mixer: model.mixer) { model.page = .mixer }
        }
        ToolbarItem(placement: .navigation) {
            RecordingBadge(mixer: model.mixer) { model.page = .mixer }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            if model.busy {
                ProgressView().controlSize(.small)
            } else if model.needsLink {
                Button(model.bridgeLink.actionTitle) {
                    Task { await model.startServices() }
                }
            }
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

/// Shows on every page while on air.
private struct OnAirBadge: View {
    @ObservedObject var mixer: MixerModel
    let open: () -> Void

    var body: some View {
        if let broadcast = mixer.status?.broadcast, broadcast.isOn {
            Button(action: open) {
                OnAirLabel(broadcast: broadcast).labelStyle(.titleAndIcon)
            }
            .help(broadcast.problems.first ?? "On air. Open the mixer")
        }
    }
}

/// Shows on every page while recording, so nobody has to wonder.
private struct RecordingBadge: View {
    @ObservedObject var mixer: MixerModel
    let open: () -> Void

    var body: some View {
        if let recording = mixer.status?.recording, recording.active {
            Button(action: open) {
                Label(RecordingSpace.clock(recording.seconds), systemImage: "record.circle.fill")
                    .labelStyle(.titleAndIcon)
                    .monospacedDigit()
                    .foregroundStyle(.red)
            }
            .help("Recording. Open the mixer")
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
        Divider()
        Button("Switch Room…") { model.openSetup(.room) }
        Button("Delete Room…", role: .destructive) {
            model.confirmDeleteRoomId = model.config.lastRoomId
        }
        .disabled(model.busy)
    }
}

/// Keeps the current track in view on the pages that do not show it.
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

extension BridgeLink {
    /// The button that fixes this state. Both run the same start-and-link step.
    var actionTitle: String {
        switch self {
        case .servicesStopped, .bridgeStopped: return "Start Services"
        case .notLinked, .otherRoom, .linked: return "Link Bridge"
        }
    }
}
