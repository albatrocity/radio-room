import SwiftUI

/// The sets of the soundboard, one shown at a time.
struct BoardSetTabs: View {
    @ObservedObject var board: BoardModel
    let shown: Int?
    let show: (Int) -> Void
    @State private var naming: Naming?
    @State private var name = ""
    @State private var removing: Board.Page?

    private enum Naming { case new, rename(Int) }

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView(.horizontal) {
                HStack(spacing: 6) {
                    ForEach(Array(board.sets.enumerated()), id: \.element.id) { index, set in tab(set, index) }
                    Button("New Set", systemImage: "plus") {
                        name = ""
                        naming = .new
                    }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
                    .padding(.horizontal, 4)
                    .help("New set")
                }
            }
            .scrollIndicators(.never)
            .fixedSize(horizontal: false, vertical: true)
            .onChange(of: shown) { _, id in withAnimation { scroll.scrollTo(id) } }
        }
        .alert(isNew ? "New Set" : "Rename Set", isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })) {
            TextField("Name", text: $name)
            Button(isNew ? "Add" : "Rename", action: save).disabled(name.trimmed.isEmpty)
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog(
            "Delete “\(removing?.name ?? "")”?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
            presenting: removing
        ) { set in
            Button("Delete", role: .destructive) { board.removeSet(set.id) }
            Button("Cancel", role: .cancel) {}
        } message: { set in
            let count = board.tiles.filter { $0.set == set.id }.count
            Text(count == 0
                ? "It has no sounds in it."
                : "Its \(count == 1 ? "sound goes" : "\(count) sounds go") too. The board's copies move to the Trash. Your original files are not touched.")
        }
    }

    private var isNew: Bool { if case .new = naming { true } else { false } }

    private func save() {
        switch naming {
        case .new: board.addSet(name.trimmed, then: show)
        case .rename(let id): board.renameSet(id, name)
        case nil: break
        }
    }

    private func tab(_ set: Board.Page, _ index: Int) -> some View {
        let isShown = set.id == shown
        let isPlaying = board.tiles.contains { $0.set == set.id && $0.playing }
        return Button { show(set.id) } label: {
            HStack(spacing: 5) {
                Text(set.name).lineLimit(1)
                // A sound can play on in a set that is not shown.
                if isPlaying { Circle().fill(.green).frame(width: 7, height: 7) }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 5)
            .foregroundStyle(isShown ? AnyShapeStyle(.white) : AnyShapeStyle(.primary))
            .background(isShown ? AnyShapeStyle(.tint) : AnyShapeStyle(.quaternary), in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .modifier(SetShortcut(index: index))
        .accessibilityAddTraits(isShown ? .isSelected : [])
        .accessibilityValue(isPlaying ? "Playing" : "")
        .contextMenu {
            Button("Rename…") {
                name = set.name
                naming = .rename(set.id)
            }
            Button("Move Left") { board.moveSet(set.id, to: index - 1) }.disabled(index == 0)
            Button("Move Right") { board.moveSet(set.id, to: index + 1) }.disabled(index == board.sets.count - 1)
            Divider()
            Button("Delete…", role: .destructive) { removing = set }.disabled(board.sets.count == 1)
        }
    }
}

/// ⌥⌘1 to ⌥⌘9. ⌘ alone changes the page of the app.
private struct SetShortcut: ViewModifier {
    let index: Int

    func body(content: Content) -> some View {
        if index < 9 {
            content
                .keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: [.command, .option])
                .help("⌥⌘\(index + 1). Right-click to rename, move, or delete")
        } else {
            content.help("Right-click to rename, move, or delete")
        }
    }
}
