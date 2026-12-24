import SwiftUI

struct CheckRow: View {
    let item: HealthItem

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: item.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                .foregroundStyle(item.ok ? .green : .orange)
                .accessibilityLabel(item.ok ? "OK" : "Needs attention")
            Text(item.label)
            Spacer()
            Text(item.detail)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.trailing)
                .textSelection(.enabled)
        }
    }
}

/// Section footers in a grouped form are trailing and full-strength by default.
struct Footnote: View {
    let text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .font(.callout)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct Warning: View {
    let text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        Label(text, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
    }
}

struct FolderField: View {
    let title: String
    @Binding var path: String

    var body: some View {
        LabeledContent(title) {
            HStack {
                Text(path.isEmpty ? "Not set" : (path as NSString).abbreviatingWithTildeInPath)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .help(path)
                Button("Choose…", action: choose)
            }
        }
    }

    private func choose() {
        if let folder = Self.choose(from: path) { path = folder }
    }

    static func choose(from path: String) -> String? {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.directoryURL = path.isEmpty ? nil : URL(fileURLWithPath: path)
        return panel.runModal() == .OK ? panel.url?.path : nil
    }
}

/// The last error or result, in one place at the bottom of the window.
private struct MessageBar: ViewModifier {
    @EnvironmentObject var model: AppModel

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .bottom, spacing: 0) {
            if !model.errorMessage.isEmpty {
                bar(model.errorMessage, symbol: "exclamationmark.triangle.fill", tint: .red) { model.errorMessage = "" }
            } else if !model.statusMessage.isEmpty {
                bar(model.statusMessage, symbol: "checkmark.circle", tint: .secondary) { model.statusMessage = "" }
                    .task(id: model.statusMessage) {
                        try? await Task.sleep(nanoseconds: 5_000_000_000)
                        if !Task.isCancelled { model.statusMessage = "" }
                    }
            }
        }
    }

    private func bar(_ text: String, symbol: String, tint: Color, dismiss: @escaping () -> Void) -> some View {
        HStack {
            Image(systemName: symbol).foregroundStyle(tint)
            Text(text).lineLimit(3).textSelection(.enabled)
            Spacer()
            Button("Dismiss", systemImage: "xmark", action: dismiss)
                .labelStyle(.iconOnly)
                .buttonStyle(.borderless)
        }
        .font(.callout)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(.bar)
        .overlay(alignment: .top) { Divider() }
    }
}

private struct DeleteRoomConfirmation: ViewModifier {
    @EnvironmentObject var model: AppModel

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Delete this room?",
            isPresented: Binding(
                get: { model.confirmDeleteRoomId != nil },
                set: { if !$0 { model.confirmDeleteRoomId = nil } }
            ),
            presenting: model.confirmDeleteRoomId
        ) { id in
            Button("Delete Room", role: .destructive) {
                Task { await model.deleteRoom(id: id) }
            }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Listeners will be disconnected. This cannot be undone.")
        }
    }
}

extension View {
    func messageBar() -> some View { modifier(MessageBar()) }
    func deleteRoomConfirmation() -> some View { modifier(DeleteRoomConfirmation()) }
}

extension Color {
    init(hex: String) {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var value: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&value)
        let r, g, b: Double
        if cleaned.count == 6 {
            r = Double((value >> 16) & 0xFF) / 255
            g = Double((value >> 8) & 0xFF) / 255
            b = Double(value & 0xFF) / 255
        } else {
            r = 0.29
            g = 0.33
            b = 0.39
        }
        self.init(red: r, green: g, blue: b)
    }
}
