import SwiftUI

/// The page to leave open on air: what is playing and anything that needs fixing.
struct ShowView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        Form {
            if !model.failingChecks.isEmpty {
                Section("Needs Attention") {
                    ForEach(model.failingChecks) { CheckRow(item: $0) }
                }
            }
            Section("Now Playing") {
                VStack(alignment: .leading, spacing: 4) {
                    Text(model.nowPlaying.title.ifEmpty("Nothing playing"))
                        .font(.title2.weight(.semibold))
                        .textSelection(.enabled)
                    if !model.nowPlaying.artist.isEmpty {
                        Text(model.nowPlaying.artist).font(.title3).foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 4)
                LabeledContent("Sources", value: sourceNames)
            }
        }
        .formStyle(.grouped)
    }

    private var sourceNames: String {
        let names = ["spotify": "Spotify", "tidal": "TIDAL", "youtube": "YouTube", "local": "Local library"]
        return model.sources.map { names[$0] ?? $0 }.joined(separator: ", ").ifEmpty("None")
    }
}

struct ChecksView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        Form {
            Section("Listening Room") {
                rows { !Self.audioIds.contains($0.id) }
            }
            Section("Audio") {
                rows { Self.audioIds.contains($0.id) }
            }
            Section("Accounts") {
                if model.sources.contains("spotify") {
                    CheckRow(item: account("Spotify", linked: model.spotifyLinked))
                }
                if model.sources.contains("tidal") {
                    CheckRow(item: account("TIDAL", linked: model.tidalLinked))
                }
                Button("Manage Sources…") { model.openSetup(.sources) }
            }
        }
        .formStyle(.grouped)
    }

    private static let audioIds: Set<String> = [
        "engine", "desk", "headphones", "mic", "music", "tts", "onair", "recording",
    ]

    private func rows(_ include: (HealthItem) -> Bool) -> some View {
        ForEach(model.checks.filter(include)) { CheckRow(item: $0) }
    }

    private func account(_ name: String, linked: Bool) -> HealthItem {
        HealthItem(id: name, label: name, ok: linked, detail: linked ? "Connected" : "Not connected")
    }
}
