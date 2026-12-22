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
        "ah", "loopback", "farrago", "ducking", "tts", "engine", "headphones", "mic", "music", "onair", "recording",
    ]

    private func rows(_ include: (HealthItem) -> Bool) -> some View {
        ForEach(model.checks.filter(include)) { CheckRow(item: $0) }
    }

    private func account(_ name: String, linked: Bool) -> HealthItem {
        HealthItem(id: name, label: name, ok: linked, detail: linked ? "Connected" : "Not connected")
    }
}

/// Live ducking controls. Device, channels, and compressor shape are in Settings.
struct DuckingView: View {
    @EnvironmentObject var model: AppModel
    /// The poll refreshes the model's threshold, so a drag keeps its own value until it ends.
    @State private var draggedThreshold: Double?

    private var threshold: Double { draggedThreshold ?? model.ducking.thresholdDb }

    var body: some View {
        if model.duckingAvailable {
            controls
        } else {
            ContentUnavailableView(
                "Ducking is unavailable",
                systemImage: "waveform.slash",
                description: Text(model.localRemoteReachable
                    ? "This local-remote build has no ducking engine. Update the DJ Mac pack to use it."
                    : "Start services to control ducking.")
            )
        }
    }

    private var controls: some View {
        Form {
            Section {
                Toggle("Duck the programme under voices", isOn: Binding(
                    get: { model.ducking.enabled },
                    set: { value in Task { await model.setDuckingEnabled(value) } }
                ))
                Toggle("Bypass", isOn: Binding(
                    get: { model.ducking.bypass },
                    set: { value in Task { await model.setDuckingBypass(value) } }
                ))
                .disabled(!model.ducking.enabled)
                LabeledContent("Threshold") {
                    HStack {
                        Slider(
                            value: Binding(get: { threshold }, set: { draggedThreshold = $0 }),
                            in: -60...0,
                            onEditingChanged: { editing in
                                guard !editing, let value = draggedThreshold else { return }
                                Task {
                                    await model.setDuckingThreshold((value * 2).rounded() / 2)
                                    draggedThreshold = nil
                                }
                            }
                        )
                        .frame(minWidth: 160)
                        Text(String(format: "%.1f dB", threshold))
                            .monospacedDigit()
                            .frame(width: 70, alignment: .trailing)
                    }
                }
            }
            Section("Levels") {
                level("Voices", model.ducking.sidechainDb, fraction: (model.ducking.sidechainDb + 60) / 60, tint: .green)
                level("Programme", model.ducking.programmeDb, fraction: (model.ducking.programmeDb + 60) / 60, tint: .green)
                level("Gain reduction", model.ducking.gainReductionDb, fraction: abs(model.ducking.gainReductionDb) / 30, tint: .orange)
            }
            Section("Engine") {
                LabeledContent("Status", value: model.ducking.running ? "Running" : "Stopped")
                LabeledContent("Device", value: model.ducking.deviceName.ifEmpty("Not set"))
                if !model.ducking.lastError.isEmpty {
                    Label(model.ducking.lastError, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.orange)
                }
                SettingsLink { Text("Ducking Settings…") }
            }
        }
        .formStyle(.grouped)
    }

    private func level(_ label: String, _ db: Double, fraction: Double, tint: Color) -> some View {
        LabeledContent(label) {
            HStack {
                ProgressView(value: model.ducking.running ? min(max(fraction, 0), 1) : 0)
                    .tint(tint)
                    .frame(minWidth: 160)
                Text(model.ducking.running ? String(format: "%.1f dB", db) : "—")
                    .monospacedDigit()
                    .frame(width: 70, alignment: .trailing)
            }
        }
    }
}
