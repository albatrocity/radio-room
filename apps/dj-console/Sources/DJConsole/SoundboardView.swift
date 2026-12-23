import SwiftUI

/// Farrago's tiles, in Advanced mode. `BoardView` is the built-in soundboard.
struct SoundboardView: View {
    @EnvironmentObject var model: AppModel

    private var tiles: [SoundboardTile] {
        if model.selectedSoundboardSet < 0 {
            return model.soundboard.selectedMirror
        }
        return model.soundboard.sets.first(where: { $0.setIndex == model.selectedSoundboardSet })?.tiles
            ?? model.soundboard.selectedMirror
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Picker("Set", selection: $model.selectedSoundboardSet) {
                    if !model.soundboard.selectedMirror.isEmpty {
                        Text("Current set").tag(-1)
                    }
                    ForEach(model.soundboard.sets) { set in
                        Text("Set \(set.setIndex + 1)").tag(set.setIndex)
                    }
                }
                .fixedSize()
                .disabled(model.soundboard.sets.isEmpty && model.soundboard.selectedMirror.isEmpty)
                Spacer()
                Button("Refresh", systemImage: "arrow.clockwise") {
                    Task { await model.pingSoundboard() }
                }
                .help("Read the sets from Farrago again")
            }

            if !model.soundboard.error.isEmpty && tiles.isEmpty {
                ContentUnavailableView(
                    "Soundboard unavailable",
                    systemImage: "square.grid.3x3",
                    description: Text(model.soundboard.error)
                )
            } else if tiles.isEmpty {
                ContentUnavailableView(
                    "No tiles yet",
                    systemImage: "square.grid.3x3",
                    description: Text("Open Farrago, then refresh to read its sets.")
                )
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 10)], spacing: 10) {
                        ForEach(tiles) { tile in
                            Button {
                                Task {
                                    if tile.playing {
                                        await model.stopSoundboardTile(tile)
                                    } else {
                                        await model.playSoundboardTile(tile)
                                    }
                                }
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(tile.title)
                                        .font(.headline)
                                        .foregroundStyle(.white)
                                        .lineLimit(2)
                                    Text(tile.playing ? "Playing" : "Ready")
                                        .font(.caption)
                                        .foregroundStyle(.white.opacity(0.85))
                                }
                                .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading)
                                .padding(10)
                                .background(Color(hex: tile.colorHex).opacity(tile.playing ? 1 : 0.85))
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.bottom, 12)
                }
            }
        }
        .padding()
        .task {
            await model.pingSoundboard()
        }
    }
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
