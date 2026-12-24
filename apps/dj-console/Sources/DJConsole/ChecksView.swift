import SwiftUI

struct ChecksView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        Form {
            SoundCheckSection(mixer: model.mixer, check: model.soundCheck)
            Section("Listening Room") {
                rows { !Self.audioIds.contains($0.id) }
                Button("Start Services") { Task { await model.startServices() } }
                    .disabled(model.busy)
                    .help("Starts whatever is not running, and links Bridge to this room")
            }
            Section("Audio") {
                rows { Self.audioIds.contains($0.id) }
            }
            Section("Accounts") {
                if model.macSettings.serviceSpotify {
                    CheckRow(item: account("Spotify", linked: model.spotifyLinked))
                    Button("Reconnect Spotify") { Task { await model.reconnectSpotify() } }
                        .disabled(!model.canReconnectSpotify)
                        .help("Use this when Spotify stops by itself. The music pauses for a few seconds")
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
