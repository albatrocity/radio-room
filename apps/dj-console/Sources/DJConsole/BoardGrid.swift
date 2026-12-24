import AppKit
import SwiftUI

/// Where tiles go when one is dragged. Squares are counted from 0, in rows.
enum BoardLayout {
    /// The same on every screen, so tiles stay where a co-host learned to find them.
    static let columns = 6

    /// Puts a tile on a square. Tiles in the way slide along, back towards where the drag came from in the
    /// same row, and otherwise on to the next empty square. `cells` is the board as it was before the drag,
    /// so a tile goes home again when the drag moves on.
    static func move(_ file: String, to target: Int, from last: Int, in cells: [String: Int]) -> [String: Int] {
        var next = cells
        next[file] = nil
        let taken = Dictionary(next.map { ($0.value, $0.key) }) { first, _ in first }
        let cameFromLeft = last < target && last / columns == target / columns
        for (tile, cell) in (cameFromLeft ? push(from: target, by: -1, taken) : nil) ?? push(from: target, by: 1, taken) ?? [:] {
            next[tile] = cell
        }
        next[file] = target
        return next
    }

    /// Nil when there is no room before the first square.
    private static func push(from target: Int, by step: Int, _ taken: [Int: String]) -> [String: Int]? {
        var moved: [String: Int] = [:]
        var cell = target
        while let tile = taken[cell] {
            cell += step
            if cell < 0 { return nil }
            moved[tile] = cell
        }
        return moved
    }
}

/// Turns squares into points and back.
struct BoardGeometry: Equatable {
    /// Below this the board scrolls sideways. All six columns fit in the narrowest pane.
    static let minimumWidth = 48.0
    /// Below this, tiles are smaller all round.
    static let fullWidth = 112.0

    let tile: CGSize
    let spacing: Double
    /// Tiles have room for only the most important parts.
    var isCompact: Bool { tile.width < Self.fullWidth }

    init(width: Double) {
        let columns = Double(BoardLayout.columns)
        let share = { (spacing: Double) in ((width - spacing * (columns - 1)) / columns).rounded(.down) }
        if share(10) >= Self.fullWidth {
            spacing = 10
            tile = CGSize(width: share(10), height: 116)
        } else {
            spacing = 6
            tile = CGSize(width: min(max(share(6), Self.minimumWidth), Self.fullWidth - 1), height: 92)
        }
    }

    func frame(_ cell: Int) -> CGRect {
        CGRect(origin: CGPoint(
            x: Double(cell % BoardLayout.columns) * (tile.width + spacing),
            y: Double(cell / BoardLayout.columns) * (tile.height + spacing)
        ), size: tile)
    }

    /// The square nearest to a point.
    func nearest(_ point: CGPoint) -> Int {
        let column = Int(max(point.x + spacing / 2, 0) / (tile.width + spacing))
        let row = Int(max(point.y + spacing / 2, 0) / (tile.height + spacing))
        return row * BoardLayout.columns + min(column, BoardLayout.columns - 1)
    }

    func size(rows: Int) -> CGSize {
        let last = frame(max(rows, 1) * BoardLayout.columns - 1)
        return CGSize(width: last.maxX, height: last.maxY)
    }

    /// Rows that fit in a height.
    func rows(in height: Double) -> Int { Int((height + spacing) / (tile.height + spacing)) }
}

/// The mouse and keyboard over the board while editing. AppKit gives every move in order, keeps scrolling at
/// the edges, and says when Shift or Command is down.
struct BoardMouse: NSViewRepresentable {
    enum Key { case delete, selectAll, escape }

    var down: (CGPoint) -> Void
    var dragged: (CGPoint) -> Void
    /// True when Shift or Command was held.
    var up: (CGPoint, Bool) -> Void
    var key: (Key) -> Void

    func makeNSView(context: Context) -> MouseView { MouseView() }
    func updateNSView(_ view: MouseView, context: Context) { view.actions = self }

    final class MouseView: NSView {
        var actions: BoardMouse?
        private var start: CGPoint?
        private var moved = false

        override var isFlipped: Bool { true }
        override var acceptsFirstResponder: Bool { true }

        /// Right-clicks go through to the tile's own menu.
        override func hitTest(_ point: NSPoint) -> NSView? {
            let event = NSApp.currentEvent
            let isMenu = event?.type == .rightMouseDown || (event?.type == .leftMouseDown && event?.modifierFlags.contains(.control) == true)
            return isMenu ? nil : super.hitTest(point)
        }

        private func point(_ event: NSEvent) -> CGPoint { convert(event.locationInWindow, from: nil) }

        override func mouseDown(with event: NSEvent) {
            window?.makeFirstResponder(self)
            start = point(event)
            moved = false
            actions?.down(point(event))
        }

        override func mouseDragged(with event: NSEvent) {
            guard let start else { return }
            let now = point(event)
            // A hand is never quite still during a click.
            if !moved, hypot(now.x - start.x, now.y - start.y) < 4 { return }
            moved = true
            autoscroll(with: event)
            actions?.dragged(point(event))
        }

        override func mouseUp(with event: NSEvent) {
            guard start != nil else { return }
            start = nil
            actions?.up(point(event), !event.modifierFlags.isDisjoint(with: [.command, .shift]))
        }

        override func keyDown(with event: NSEvent) {
            switch event.keyCode {
            case 51, 117: actions?.key(.delete)
            case 53:
                // The rest of a cancelled drag is ignored.
                start = nil
                actions?.key(.escape)
            default: super.keyDown(with: event)
            }
        }

        override func selectAll(_ sender: Any?) { actions?.key(.selectAll) }
    }
}
