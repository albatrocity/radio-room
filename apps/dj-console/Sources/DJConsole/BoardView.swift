import SwiftUI
import UniformTypeIdentifiers

/// The soundboard. The audio engine keeps and plays the sounds.
struct BoardView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var board: BoardModel
    @State private var editing = false
    @State private var choosing = false
    @State private var showsRemote = false
    @AppStorage("soundboardSet") private var chosenSet = 0
    @State private var selection: Set<String> = []
    @State private var removing: Set<String> = []

    var body: some View {
        Group {
            if board.board == nil {
                ContentUnavailableView {
                    Label("The mixer is not running", systemImage: "square.grid.3x3")
                } description: {
                    Text("The soundboard plays through it.")
                } actions: {
                    Button("Start Services") { Task { await model.startServices() } }
                        .disabled(model.busy)
                }
            } else {
                GeometryReader { space in page(isNarrow: space.size.width < 640) }
            }
        }
        .task { await board.watch() }
        .fileImporter(isPresented: $choosing, allowedContentTypes: [.audio], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let files): Task { if let set { await board.add(files, to: set) } }
            case .failure(let error): board.error = error.localizedDescription
            }
        }
        .confirmationDialog(
            removingTitle,
            isPresented: Binding(get: { !removing.isEmpty }, set: { if !$0 { removing = [] } })
        ) {
            Button("Remove", role: .destructive) { board.remove(removing) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The board's copies move to the Trash. Your original files are not touched.")
        }
    }

    /// The one that is shown. The first, if the chosen one is gone.
    private var set: Int? { (board.sets.first { $0.id == chosenSet } ?? board.sets.first)?.id }
    private var tiles: [Board.Tile] { board.tiles.filter { $0.set == set } }

    private var removingTitle: String {
        let names = board.tiles.filter { removing.contains($0.file) }.map(\.name)
        return names.count == 1 ? "Remove “\(names[0])”?" : "Remove \(names.count) sounds?"
    }

    private func remoteLabel(_ remote: Board.Remote) -> String {
        if !remote.on { return "Remote" }
        if remote.problem != nil { return "Remote: problem" }
        return remote.devices == 0 ? "Remote On" : "Remote: \(remote.devices) connected"
    }

    /// Narrow is beside a wide room view.
    private func page(isNarrow: Bool) -> some View {
        VStack(alignment: .leading, spacing: isNarrow ? 8 : 12) {
            HStack {
                Button("Stop All", systemImage: "stop.fill") { board.stopAll() }
                    .disabled(!board.isPlaying)
                    .help("Stop every sound (⌘.)")
                Spacer()
                if board.adding { ProgressView().controlSize(.small) }
                if let remote = board.board?.remote {
                    Button { showsRemote = true } label: {
                        Label(remoteLabel(remote), systemImage: "iphone.radiowaves.left.and.right")
                            .labelStyle(OptionalTitle(isShown: !isNarrow))
                            .foregroundStyle(remote.on && isNarrow ? AnyShapeStyle(remote.problem == nil ? .green : .orange) : AnyShapeStyle(.primary))
                    }
                    .help(isNarrow ? remoteLabel(remote) : "Play sounds from phones and other computers")
                    .popover(isPresented: $showsRemote, arrowEdge: .bottom) {
                        BoardRemoteView(remote: remote) { board.setRemote($0) }
                    }
                }
                Toggle("Edit", isOn: $editing)
                    .toggleStyle(.button)
                    .disabled(board.tiles.isEmpty)
                    .help("Change and move tiles without playing them")
                Button { choosing = true } label: {
                    Label("Add Sounds…", systemImage: "plus").labelStyle(OptionalTitle(isShown: !isNarrow))
                }
                .help("Add sounds from audio files")
            }
            if !board.error.isEmpty { Warning(board.error) }
            BoardSetTabs(board: board, shown: set) { chosenSet = $0 }
            BoardGrid(board: board, tiles: tiles, editing: $editing, selection: $selection) { removing = $0 } add: { files, cell in
                Task { if let set { await board.add(files, to: set, at: cell) } }
            }
                // Each set scrolls by itself, and nothing slides from one to another.
                .id(set)
                .overlay {
                    if tiles.isEmpty {
                        ContentUnavailableView {
                            Label("No sounds yet", systemImage: "square.grid.3x3")
                        } description: {
                            Text("Drag audio files here, or choose Add Sounds.")
                        }
                        .allowsHitTesting(false)
                    }
                }
            if editing {
                Divider()
                TileEditor(board: board, tiles: tiles.filter { selection.contains($0.file) }, isNarrow: isNarrow) { removing = selection }
            }
        }
        .padding(isNarrow ? 8 : 16)
        .onChange(of: tiles.map(\.file)) { _, files in selection.formIntersection(files) }
        .onChange(of: board.tiles.isEmpty) { _, isEmpty in if isEmpty { editing = false } }
        .onChange(of: editing) { _, on in if !on { selection = [] } }
    }
}

private struct OptionalTitle: LabelStyle {
    let isShown: Bool

    func makeBody(configuration: Configuration) -> some View {
        if isShown {
            Label { configuration.title } icon: { configuration.icon }.labelStyle(.titleAndIcon)
        } else {
            configuration.icon.accessibilityRepresentation { configuration.title }
        }
    }
}

/// Tiles on their squares. While editing it takes the mouse itself, for moving and selecting.
private struct BoardGrid: View {
    @ObservedObject var board: BoardModel
    /// The ones in the set that is shown.
    let tiles: [Board.Tile]
    @Binding var editing: Bool
    @Binding var selection: Set<String>
    let remove: (Set<String>) -> Void
    let add: ([URL], Int) -> Void
    @State private var move: Move?
    @State private var box: Box?
    /// Stays above the others until it has settled on its square.
    @State private var lastMoved: String?
    /// The square that dropped files would go on.
    @State private var dropCell: Int?

    private struct Move {
        let file: String
        /// The board before the drag.
        let before: [String: Int]
        /// From the tile's corner to the pointer.
        let grip: CGSize
        var corner: CGPoint
        var cell: Int
        var cells: [String: Int]
        var started = false
    }

    /// Dragged out from an empty square to select what is in it.
    private struct Box {
        let from: CGPoint
        var to: CGPoint
        var dragged = false

        var frame: CGRect {
            CGRect(x: min(from.x, to.x), y: min(from.y, to.y), width: abs(to.x - from.x), height: abs(to.y - from.y))
        }
    }

    private var isMoving: Bool { move?.started == true }

    var body: some View {
        GeometryReader { space in
            let geometry = BoardGeometry(width: space.size.width - 12)
            let rows = rows(geometry, space.size.height - 12)
            let size = geometry.size(rows: rows)
            ScrollView([.vertical, .horizontal]) {
                ZStack(alignment: .topLeading) {
                    emptySquares(geometry, rows)
                    ForEach(tiles) { tile($0, geometry) }
                    if let box, box.dragged {
                        Rectangle()
                            .fill(.tint.opacity(0.15))
                            .overlay { Rectangle().strokeBorder(.tint) }
                            .frame(width: box.frame.width, height: box.frame.height)
                            .offset(x: box.frame.minX, y: box.frame.minY)
                    }
                    if editing {
                        BoardMouse(
                            down: { down($0, geometry) }, dragged: { dragged($0, geometry) },
                            up: { up($0, adding: $1) }, key: key
                        )
                        .accessibilityHidden(true)
                        .zIndex(3)
                    }
                }
                .frame(width: size.width, height: size.height, alignment: .topLeading)
                .contentShape(Rectangle())
                .onDrop(of: [.fileURL], delegate: FileDrop(cell: $dropCell, geometry: geometry, add: add))
                .padding(6)
                // Without this a small board sits in the middle.
                .frame(minWidth: space.size.width, minHeight: space.size.height, alignment: .topLeading)
            }
            // Otherwise a board that fits would still slide about.
            .scrollBounceBehavior(.basedOnSize, axes: [.vertical, .horizontal])
        }
        .onChange(of: editing) { _, _ in (move, box) = (nil, nil) }
    }

    /// Always enough to fill the page, and one spare row to drop into.
    private func rows(_ geometry: BoardGeometry, _ height: Double) -> Int {
        let last = tiles.map(\.cell).max().map { $0 / BoardLayout.columns + 1 } ?? 0
        return max(last + (editing || dropCell != nil ? 1 : 0), geometry.rows(in: height), 1)
    }

    /// Outlines, only while something is being dragged.
    private func emptySquares(_ geometry: BoardGeometry, _ rows: Int) -> some View {
        ForEach(0..<rows * BoardLayout.columns, id: \.self) { cell in
            let frame = geometry.frame(cell)
            let isTarget = cell == dropCell || (isMoving && cell == move?.cell)
            RoundedRectangle(cornerRadius: 10)
                .strokeBorder(isTarget ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary.opacity(0.5)), lineWidth: isTarget ? 2 : 1)
                .frame(width: frame.width, height: frame.height)
                .offset(x: frame.minX, y: frame.minY)
        }
        .opacity(isMoving || dropCell != nil ? 1 : 0)
        .animation(.easeOut(duration: 0.15), value: isMoving || dropCell != nil)
        .accessibilityHidden(true)
    }

    private func tile(_ tile: Board.Tile, _ geometry: BoardGeometry) -> some View {
        let isMoved = isMoving && move?.file == tile.file
        let cell = isMoving ? move?.cells[tile.file] ?? tile.cell : tile.cell
        let corner = isMoved ? move?.corner ?? .zero : geometry.frame(cell).origin
        return BoardTile(tile: tile, editing: editing, isCompact: geometry.isCompact) {
            board.press(tile)
        } release: {
            board.release(tile)
        }
        .frame(width: geometry.tile.width, height: geometry.tile.height)
        .overlay {
            if editing, selection.contains(tile.file) || isMoved {
                RoundedRectangle(cornerRadius: 13).strokeBorder(.tint, lineWidth: 3).padding(-4)
            }
        }
        // One shape, or the outline would cast a shadow on the tile.
        .compositingGroup()
        .shadow(color: .black.opacity(isMoved ? 0.35 : 0), radius: 8, y: 4)
        .offset(x: corner.x, y: corner.y)
        // The one being dragged stays under the pointer. The rest slide.
        .animation(isMoved ? nil : .spring(duration: 0.25), value: corner)
        .zIndex(isMoved ? 2 : lastMoved == tile.file ? 1 : 0)
        .contextMenu {
            let files = selection.contains(tile.file) ? selection : [tile.file]
            if !editing {
                Button("Edit") {
                    editing = true
                    selection = [tile.file]
                }
            }
            Button(files.count == 1 ? "Remove…" : "Remove \(files.count) Sounds…", role: .destructive) { remove(files) }
        }
        .modifier(SelectableForVoiceOver(isOn: editing, isSelected: selection.contains(tile.file)) { toggle(tile.file) })
    }

    // MARK: Mouse and keyboard

    private func down(_ point: CGPoint, _ geometry: BoardGeometry) {
        guard let tile = tiles.first(where: { geometry.frame($0.cell).contains(point) }) else {
            box = Box(from: point, to: point)
            return
        }
        let corner = geometry.frame(tile.cell).origin
        let cells = Dictionary(tiles.map { ($0.file, $0.cell) }) { first, _ in first }
        move = Move(
            file: tile.file, before: cells, grip: CGSize(width: point.x - corner.x, height: point.y - corner.y),
            corner: corner, cell: tile.cell, cells: cells
        )
    }

    private func dragged(_ point: CGPoint, _ geometry: BoardGeometry) {
        if var next = move {
            next.started = true
            next.corner = CGPoint(x: point.x - next.grip.width, y: point.y - next.grip.height)
            let cell = geometry.nearest(CGPoint(
                x: next.corner.x + geometry.tile.width / 2, y: next.corner.y + geometry.tile.height / 2
            ))
            if cell != next.cell {
                next.cells = BoardLayout.move(next.file, to: cell, from: next.cell, in: next.before)
                next.cell = cell
            }
            move = next
        } else if box != nil {
            box?.to = point
            box?.dragged = true
        }
        // Live, so it is clear what letting go would select.
        if let box, box.dragged {
            selection = Set(tiles.filter { geometry.frame($0.cell).intersects(box.frame) }.map(\.file))
        }
    }

    private func up(_ point: CGPoint, adding: Bool) {
        if let move {
            if move.started {
                lastMoved = move.file
                board.arrange(move.cells)
            } else if adding {
                toggle(move.file)
            } else {
                selection = [move.file]
            }
        } else if box?.dragged == false, !adding {
            selection = []
        }
        (move, box) = (nil, nil)
    }

    private func toggle(_ file: String) { selection.formSymmetricDifference([file]) }

    private func key(_ key: BoardMouse.Key) {
        switch key {
        case .delete: if !selection.isEmpty { remove(selection) }
        case .selectAll: selection = Set(tiles.map(\.file))
        case .escape:
            if move == nil, box == nil { selection = [] }
            (move, box) = (nil, nil)
        }
    }
}

private struct SelectableForVoiceOver: ViewModifier {
    let isOn: Bool
    let isSelected: Bool
    let toggle: () -> Void

    func body(content: Content) -> some View {
        if isOn {
            content
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
                .accessibilityHint("Selects it for editing")
                .accessibilityAction(.default, toggle)
        } else {
            content
        }
    }
}

/// Files from the Finder, dropped on a square.
private struct FileDrop: DropDelegate {
    @Binding var cell: Int?
    let geometry: BoardGeometry
    let add: @MainActor ([URL], Int) -> Void

    func validateDrop(info: DropInfo) -> Bool { info.hasItemsConforming(to: [.fileURL]) }
    func dropEntered(info: DropInfo) { cell = geometry.nearest(info.location) }
    func dropExited(info: DropInfo) { cell = nil }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        cell = geometry.nearest(info.location)
        return DropProposal(operation: .copy)
    }

    func performDrop(info: DropInfo) -> Bool {
        let target = geometry.nearest(info.location)
        cell = nil
        let items = info.itemProviders(for: [.fileURL])
        Task { @MainActor in
            var files: [URL] = []
            for item in items {
                if let file = await item.fileURL() { files.append(file) }
            }
            add(files, target)
        }
        return !items.isEmpty
    }
}

private extension NSItemProvider {
    @MainActor func fileURL() async -> URL? {
        await withCheckedContinuation { done in
            _ = loadObject(ofClass: URL.self) { url, _ in done.resume(returning: url) }
        }
    }
}

private struct BoardTile: View {
    let tile: Board.Tile
    let editing: Bool
    let isCompact: Bool
    let press: () -> Void
    let release: () -> Void
    @State private var isDown = false

    var body: some View {
        if editing {
            face.help("Click to select, drag to move")
        } else {
            // For VoiceOver, which only runs the action. A mouse or key has already played it by then.
            Button { if !isDown, NSApp.currentEvent?.type != .leftMouseUp { press() } } label: { face }
                .buttonStyle(PressReporting(changed: pressed))
                .onDisappear { if isDown { pressed(false) } }
                .accessibilityLabel(tile.name)
                .accessibilityValue(tile.problem ?? (tile.playing ? "Playing" : "Ready"))
        }
    }

    /// Plays when the mouse goes down. A button's action waits for it to come up.
    private func pressed(_ down: Bool) {
        if down {
            // Sliding off a tile and back on, still holding the mouse, is not a second press.
            if NSApp.currentEvent?.type == .leftMouseDragged { return }
            isDown = true
            press()
        } else if isDown {
            isDown = false
            if tile.mode == .hold { release() }
        }
    }

    private var face: some View {
        VStack(alignment: .leading, spacing: isCompact ? 2 : 6) {
            Text(tile.name)
                .font(isCompact ? .caption.weight(.semibold) : .headline)
                .lineLimit(2)
                .minimumScaleFactor(isCompact ? 0.85 : 1)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            HStack(spacing: 6) {
                switch tile.mode {
                case .once: EmptyView()
                case .loop: Image(systemName: "repeat")
                case .hold: Image(systemName: "hand.tap")
                }
                if tile.duckAudio { Image(systemName: "arrow.down.right.and.arrow.up.left") }
                if tile.problem != nil { Image(systemName: "exclamationmark.triangle.fill") }
                Spacer(minLength: 0)
                // The symbols matter more when there is no room for both.
                if !isCompact || !hasSymbols || tile.playing { Text(clock).monospacedDigit().lineLimit(1).fixedSize() }
            }
            .font(isCompact ? .caption2 : .caption)
            // The symbols differ in height, which would make tiles in a row uneven.
            .frame(height: 16)
        }
        // Between the symbols and the time, and as large as fits under two lines of name.
        .overlay(alignment: .bottom) {
            if !tile.emoji.isEmpty {
                Text(tile.emoji).font(.system(size: isCompact ? 24 : 42))
                    // Two do not fit side by side in a narrow tile.
                    .lineLimit(1).minimumScaleFactor(0.4)
                    .frame(height: isCompact ? 28 : 48)
                    .padding(.bottom, isCompact ? 16 : 0).accessibilityHidden(true)
            }
        }
        .foregroundStyle(.white)
        .padding(isCompact ? 5 : 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(hex: tile.color).opacity(tile.playing || isDown ? 1 : 0.75), in: shape)
        // Along the bottom edge, so the name keeps two lines.
        .overlay(alignment: .bottomLeading) {
            GeometryReader { space in
                Rectangle()
                    .fill(.white.opacity(0.9))
                    .frame(width: space.size.width * progress, height: 5)
                    .frame(maxHeight: .infinity, alignment: .bottom)
            }
            .clipShape(shape)
            .opacity(tile.playing ? 1 : 0)
        }
        .overlay { shape.strokeBorder(.white.opacity(tile.playing ? 0.9 : 0), lineWidth: 2) }
        .contentShape(shape)
        .help(tile.problem ?? (isCompact ? "\(tile.name). \(help)" : help))
    }

    private var hasSymbols: Bool { tile.mode != .once || tile.duckAudio || tile.problem != nil }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 10) }

    private var progress: Double {
        guard let seconds = tile.seconds, seconds > 0 else { return 0 }
        return min(max(tile.positionSeconds / seconds, 0), 1)
    }

    /// Time left while it plays, except in a loop, which has none.
    private var clock: String {
        guard let seconds = tile.seconds else { return "" }
        let left = tile.playing && tile.mode != .loop ? max(seconds - tile.positionSeconds, 0) : seconds
        return left < 10 ? String(format: "%.1f s", left) : String(format: "%d:%02d", Int(left) / 60, Int(left) % 60)
    }

    private var help: String {
        switch tile.mode {
        case .once, .loop: return tile.playing ? "Press to stop" : "Press to play"
        case .hold: return "Plays while you hold it"
        }
    }
}

private struct PressReporting: ButtonStyle {
    let changed: (Bool) -> Void

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.onChange(of: configuration.isPressed) { _, down in changed(down) }
    }
}

/// Settings for every selected tile at once. A change goes to all of them.
private struct TileEditor: View {
    @ObservedObject var board: BoardModel
    let tiles: [Board.Tile]
    let isNarrow: Bool
    let remove: () -> Void
    @State private var name = ""
    @FocusState private var isNaming: Bool

    private var files: Set<String> { Set(tiles.map(\.file)) }
    private var one: Board.Tile? { tiles.count == 1 ? tiles[0] : nil }

    var body: some View {
        Group {
            if let first = tiles.first {
                VStack(alignment: .leading, spacing: 10) {
                    if isNarrow {
                        HStack {
                            title
                            Spacer(minLength: 0)
                            removeButton.labelStyle(.iconOnly).help("Remove…")
                        }
                        HStack {
                            colors
                            Spacer(minLength: 0)
                            moveToSet(from: first.set)
                        }
                        HStack(spacing: 16) {
                            plays
                            ducks
                        }
                        level(first.gain)
                    } else {
                        HStack {
                            title
                            Spacer()
                            colors
                            moveToSet(from: first.set)
                            removeButton
                        }
                        HStack(spacing: 16) {
                            plays
                            ducks
                            level(first.gain)
                        }
                    }
                    if let problem = one?.problem { Warning(problem) }
                }
            } else {
                Text("Click a tile to change it, or drag it to another square. Select several with ⌘-click, or by dragging across empty space.")
                    .fixedSize(horizontal: false, vertical: true)
                    .font(.callout)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
        .onChange(of: one?.file, initial: true) { old, _ in
            save(name, for: old)
            name = one?.name ?? ""
        }
        // Clicking elsewhere keeps what was typed, as Return does.
        .onChange(of: isNaming) { _, naming in if !naming { save(name, for: one?.file) } }
        .onDisappear { save(name, for: one?.file) }
    }

    @ViewBuilder
    private var title: some View {
        EmojiField(emoji: shared(\.emoji), files: files) { board.setEmoji(files, $0) }
        if one != nil {
            TextField("Name", text: $name)
                .focused($isNaming)
                .onSubmit { save(name, for: one?.file) }
                .frame(maxWidth: isNarrow ? .infinity : 260)
        } else {
            Text("\(tiles.count) sounds").font(.headline)
        }
    }

    private var removeButton: some View {
        Button("Remove…", systemImage: "trash", role: .destructive, action: remove)
    }

    @ViewBuilder
    private func moveToSet(from shown: Int) -> some View {
        if board.sets.count > 1 {
            Menu("Move to Set") {
                ForEach(board.sets.filter { $0.id != shown }) { set in
                    Button(set.name) { board.move(files, toSet: set.id) }
                }
            }
            .fixedSize()
        }
    }

    private var plays: some View {
        Picker("Plays", selection: Binding(
            get: { shared(\.mode) }, set: { if let mode = $0 { board.setMode(files, mode) } }
        )) {
            if shared(\.mode) == nil { Text("Mixed").tag(Board.Tile.Mode?.none) }
            Text("Once").tag(Board.Tile.Mode?.some(.once))
            Text("In a loop").tag(Board.Tile.Mode?.some(.loop))
            Text("While held").tag(Board.Tile.Mode?.some(.hold))
        }
        .fixedSize()
    }

    private var ducks: some View {
        Toggle("Duck Music", sources: tiles.map { tile in
            Binding(get: { tile.duckAudio }, set: { board.setDucks([tile.file], $0) })
        }, isOn: \.self)
        .toggleStyle(.checkbox)
        .fixedSize()
    }

    private func level(_ gain: Double) -> some View {
        GainSlider(title: shared(\.gain) == nil ? "Level (mixed)" : "Level", gain: gain) { board.setGain(files, $0) }
    }

    private var colors: some View {
        HStack(spacing: 6) {
            ForEach(BoardModel.colors, id: \.hex) { color in
                let isChosen = shared(\.color) == color.hex
                Button { board.setColor(files, color.hex) } label: {
                    Circle()
                        .fill(Color(hex: color.hex))
                        .frame(width: 18, height: 18)
                        .overlay { Circle().strokeBorder(.primary, lineWidth: isChosen ? 2 : 0) }
                }
                .buttonStyle(.plain)
                .help(color.name)
                .accessibilityLabel(color.name)
                .accessibilityAddTraits(isChosen ? .isSelected : [])
            }
        }
    }

    /// Nil when the tiles differ.
    private func shared<Value: Equatable>(_ setting: KeyPath<Board.Tile, Value>) -> Value? {
        guard let first = tiles.first?[keyPath: setting], tiles.allSatisfy({ $0[keyPath: setting] == first }) else { return nil }
        return first
    }

    private func save(_ name: String, for file: String?) {
        guard let tile = board.tiles.first(where: { $0.file == file }), !name.trimmed.isEmpty, name.trimmed != tile.name else { return }
        board.setName(tile.file, name.trimmed)
    }
}

/// Holds up to two emoji. Typing or picking a third drops the first.
private struct EmojiField: View {
    /// Nil when the tiles differ.
    let emoji: String?
    let files: Set<String>
    let set: (String) -> Void
    @State private var text = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        HStack(spacing: 2) {
            TextField("Emoji", text: $text, prompt: Text(emoji == nil ? "Mixed" : "Emoji").font(.caption))
                .labelsHidden()
                .font(.title2)
                .multilineTextAlignment(.center)
                .frame(width: 64)
                .focused($isFocused)
            Button("Choose an Emoji", systemImage: "face.smiling") {
                // The Mac's own picker types into the field that has the keyboard.
                isFocused = true
                DispatchQueue.main.async { NSApp.orderFrontCharacterPalette(nil) }
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .help("Choose up to two emoji")
        }
        .onChange(of: files, initial: true) { _, _ in text = emoji ?? "" }
        .onChange(of: emoji) { _, next in text = next ?? "" }
        .onChange(of: text) { _, typed in
            guard typed != emoji ?? "" else { return }
            let next = typed.isEmpty ? "" : BoardModel.emoji(in: typed) ?? emoji ?? ""
            text = next
            if next != emoji ?? "" { set(next) }
        }
    }
}
