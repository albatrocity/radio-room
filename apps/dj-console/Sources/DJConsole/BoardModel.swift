import Foundation
import UniformTypeIdentifiers

/// The built-in soundboard, as the engine reports it (`apps/audio-engine/src/board.rs`).
struct Board: Decodable, Equatable {
    /// Where to copy files before adding them. Nil when the engine cannot keep any.
    var folder: String?
    /// Pages of tiles. Never empty.
    var sets: [Page]
    var tiles: [Tile]
    /// Nil from an engine that is older than this app.
    var remote: Remote?

    /// The page other devices on the network play tiles from.
    struct Remote: Decodable, Equatable {
        var on: Bool
        var port: Int
        /// How many have the page open.
        var devices: Int
        /// Why it cannot be reached.
        var problem: String?
    }

    /// A set. Called this in code because `Set` is taken.
    struct Page: Decodable, Equatable, Identifiable {
        var id: Int
        var name: String
    }

    struct Tile: Decodable, Equatable, Identifiable {
        enum Mode: String, Codable, CaseIterable { case once, loop, hold }

        /// Its copy in the board's folder. No two tiles share one.
        var file: String
        var name: String
        var color: String
        /// Shown large. Empty for none.
        var emoji: String
        /// The ID of the set it is in.
        var set: Int
        /// Its square in the set, from 0 in rows. Squares may be empty.
        var cell: Int
        var gain: Double
        var duckAudio: Bool
        var mode: Mode
        /// Nil until the engine has read the file.
        var seconds: Double?
        var playing: Bool
        var positionSeconds: Double
        /// Why it cannot be played.
        var problem: String?

        var id: String { file }
    }
}

/// The Soundboard page's copy of the engine's board. The engine keeps the list; this copies the files.
@MainActor
final class BoardModel: ObservableObject {
    @Published private(set) var board: Board?
    @Published private(set) var adding = false
    @Published var error = ""

    private let client: EngineClient
    /// Commands go one at a time, so letting go of a tile cannot overtake pressing it.
    private var last: Task<Void, Never>?
    /// Changes not sent yet, by tile. A slider makes them faster than they can be sent.
    private var waiting: [String: [String: Any]] = [:]
    /// Counts commands, so an answer from before one does not move a control back.
    private var commands = 0
    private var unanswered = 0

    init(client: EngineClient) {
        self.client = client
    }

    var tiles: [Board.Tile] { board?.tiles ?? [] }
    var sets: [Board.Page] { board?.sets ?? [] }
    var isPlaying: Bool { tiles.contains(where: \.playing) }

    /// Runs while the Soundboard page is open.
    func watch() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(nanoseconds: 150_000_000)
        }
    }

    func refresh() async {
        let before = commands
        let next = try? await client.board()
        guard before == commands, unanswered == 0, !Task.isCancelled else { return }
        show(next)
    }

    private func show(_ next: Board?) {
        if next != board { board = next }
    }

    // MARK: Playing

    /// Starts the tile, or stops it when it is playing. The engine decides which.
    func press(_ tile: Board.Tile) { send { try await $0.fire(tile.file, "press") } }

    /// Lets go of a tile that plays only while held.
    func release(_ tile: Board.Tile) { send { try await $0.fire(tile.file, "stop") } }

    func stopAll() { send { try await $0.stopTiles() } }

    func setRemote(_ on: Bool) {
        guard var next = board else { return }
        next.remote?.on = on
        show(next)
        send { try await $0.setBoardRemote(on) }
    }

    // MARK: Editing

    func setName(_ file: String, _ name: String) { change([file], ["name": name]) { $0.name = name } }
    func setColor(_ files: Set<String>, _ color: String) { change(files, ["color": color]) { $0.color = color } }
    func setGain(_ files: Set<String>, _ gain: Double) { change(files, ["gain": gain]) { $0.gain = gain } }
    func setDucks(_ files: Set<String>, _ on: Bool) { change(files, ["duckAudio": on]) { $0.duckAudio = on } }
    func setMode(_ files: Set<String>, _ mode: Board.Tile.Mode) { change(files, ["mode": mode.rawValue]) { $0.mode = mode } }

    func setEmoji(_ files: Set<String>, _ emoji: String) { change(files, ["emoji": emoji]) { $0.emoji = emoji } }
    /// They keep their squares there if those are empty.
    func move(_ files: Set<String>, toSet set: Int) { change(files, ["set": set]) { $0.set = set } }

    /// The last two emoji in some text, because a new one is typed after the old ones. Nil when there are none.
    static func emoji(in text: String) -> String? {
        let found = text.filter { character in
            guard let first = character.unicodeScalars.first?.properties, first.isEmoji else { return false }
            // Digits count as emoji too, unless something after them makes them one.
            return first.isEmojiPresentation || character.unicodeScalars.count > 1
        }
        return found.isEmpty ? nil : String(found.suffix(2))
    }

    // MARK: Sets

    /// Answers with the new set's ID.
    func addSet(_ name: String, then open: @escaping (Int) -> Void) {
        send {
            let next = try await $0.addSet(name)
            if let id = next.sets.map(\.id).max() { open(id) }
            return next
        }
    }

    func renameSet(_ id: Int, _ name: String) {
        guard var next = board, let index = next.sets.firstIndex(where: { $0.id == id }), !name.trimmed.isEmpty else { return }
        next.sets[index].name = name.trimmed
        show(next)
        send { try await $0.changeSet(id, ["name": name.trimmed]) }
    }

    func moveSet(_ id: Int, to index: Int) {
        guard var next = board, let from = next.sets.firstIndex(where: { $0.id == id }), next.sets.indices.contains(index) else { return }
        next.sets.insert(next.sets.remove(at: from), at: index)
        show(next)
        send { try await $0.changeSet(id, ["index": index]) }
    }

    /// Takes its sounds with it.
    func removeSet(_ id: Int) {
        remove(Set(tiles.filter { $0.set == id }.map(\.file)))
        send { try await $0.removeSet(id) }
    }

    // MARK: Moving

    /// Moves tiles to these squares of the set they are in, all in one go.
    func arrange(_ cells: [String: Int]) {
        let moved = cells.filter { file, cell in tiles.contains { $0.file == file && $0.cell != cell } }
        guard !moved.isEmpty, var next = board else { return }
        for index in next.tiles.indices { next.tiles[index].cell = moved[next.tiles[index].file] ?? next.tiles[index].cell }
        next.tiles.sort { $0.cell < $1.cell }
        show(next)
        send { try await $0.arrangeTiles(moved) }
    }

    /// Show the change at once, then send it.
    private func change(_ files: Set<String>, _ body: [String: Any], _ apply: (inout Board.Tile) -> Void) {
        guard var next = board else { return }
        for index in next.tiles.indices where files.contains(next.tiles[index].file) {
            apply(&next.tiles[index])
            let file = next.tiles[index].file
            let isQueued = waiting[file] != nil
            waiting[file, default: [:]].merge(body) { $1 }
            if isQueued { continue }
            send { [weak self] client in
                guard let body = self?.waiting.removeValue(forKey: file) else { return try await client.board() }
                return try await client.changeTile(file, body)
            }
        }
        show(next)
    }

    // MARK: Adding and removing

    static let colors: [(name: String, hex: String)] = [
        ("Blue", "#2563eb"), ("Green", "#15803d"), ("Orange", "#c2410c"), ("Purple", "#7e22ce"),
        ("Red", "#b91c1c"), ("Teal", "#0f766e"), ("Pink", "#be185d"), ("Gray", "#4b5563"),
    ]

    /// Copies files onto the board, so moving or deleting the originals does not break a tile.
    /// They go on this square and the empty ones after it, or after the set's last tile.
    func add(_ files: [URL], to set: Int, at cell: Int? = nil) async {
        guard let folder = board?.folder else {
            error = "The mixer cannot keep soundboard files."
            return
        }
        adding = true
        defer { adding = false }
        var problems: [String] = []
        var cell = cell
        for file in files {
            guard Self.isAudio(file) else {
                problems.append("\(file.lastPathComponent) is not an audio file.")
                continue
            }
            let copy = URL(fileURLWithPath: folder).appendingPathComponent(Self.copyName(for: file))
            do {
                // Off the main thread, because a file in iCloud is downloaded first.
                try await Task.detached { try FileManager.default.copyItem(at: file, to: copy) }.value
                let next = try await client.addTile(
                    copy.lastPathComponent, name: file.deletingPathExtension().lastPathComponent,
                    color: Self.colors[tiles.count % Self.colors.count].hex, set: set, cell: cell
                )
                cell = cell.map { $0 + 1 }
                commands += 1
                show(next)
            } catch {
                try? FileManager.default.removeItem(at: copy)
                problems.append("\(file.lastPathComponent) was not added. \(error.localizedDescription)")
            }
        }
        error = problems.joined(separator: "\n")
    }

    /// The copies go to the Trash, because the originals may be gone.
    func remove(_ files: Set<String>) {
        let folder = board?.folder
        for file in files.sorted() {
            send {
                let next = try await $0.removeTile(file)
                if let folder {
                    try? FileManager.default.trashItem(
                        at: URL(fileURLWithPath: folder).appendingPathComponent(file), resultingItemURL: nil
                    )
                }
                return next
            }
        }
    }

    /// Types macOS does not always know as audio, though the engine plays them.
    private static let otherAudio: Set<String> = ["ogg", "oga", "opus", "flac", "webm", "mka"]

    static func isAudio(_ file: URL) -> Bool {
        let suffix = file.pathExtension.lowercased()
        return file.isFileURL
            && (otherAudio.contains(suffix) || UTType(filenameExtension: suffix)?.conforms(to: .audio) == true)
    }

    /// Unique, and safe in a URL whatever the original was called.
    static func copyName(for file: URL) -> String {
        UUID().uuidString + "." + file.pathExtension.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }

    // MARK: Sending

    private func send(_ ask: @escaping (EngineClient) async throws -> Board) {
        let before = last
        commands += 1
        unanswered += 1
        last = Task {
            await before?.value
            do {
                let next = try await ask(client)
                unanswered -= 1
                // Otherwise a later command's change would flicker back.
                if unanswered == 0 { show(next) }
                error = ""
            } catch {
                unanswered -= 1
                self.error = error.localizedDescription
            }
            commands += 1
        }
    }
}
