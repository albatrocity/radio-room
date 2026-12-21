import Foundation

/// Farrago tiles, read and fired through local-remote.
extension AppModel {
    func pingSoundboard() async {
        let ping = URL(string: config.localRemoteURL + "/api/soundboard/ping")!
        _ = try? await LocalClient.sendJSON(ping, method: "POST")
        try? await Task.sleep(nanoseconds: 600_000_000)
        await refreshSoundboard()
    }

    func playSoundboardTile(_ tile: SoundboardTile) async {
        await soundboardAction("/api/soundboard/play", tile: tile)
    }

    func stopSoundboardTile(_ tile: SoundboardTile) async {
        await soundboardAction("/api/soundboard/stop", tile: tile)
    }

    func refreshSoundboard() async {
        do {
            let state = try await LocalClient.getJSON(URL(string: config.localRemoteURL + "/api/soundboard/state")!)
            assign(\.soundboard, parseSoundboard(state))
            if selectedSoundboardSet < 0, let first = soundboard.sets.first {
                selectedSoundboardSet = first.setIndex
            }
        } catch {
            assign(\.soundboard.error, "Start services, then turn on the soundboard in Settings → Farrago.")
        }
    }

    func soundboardAction(_ path: String, tile: SoundboardTile) async {
        var body: [String: Any] = ["x": tile.x, "y": tile.y]
        if let setIndex = tile.setIndex {
            body["set"] = setIndex
        } else {
            body["useSelectedSet"] = true
        }
        do {
            let result = try await LocalClient.sendJSON(
                URL(string: config.localRemoteURL + path)!,
                method: "POST",
                body: body
            )
            if (result["ok"] as? Bool) == false {
                errorMessage = (result["error"] as? String) ?? "Soundboard command failed"
            }
            await refreshSoundboard()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func parseSoundboard(_ state: [String: Any]) -> SoundboardState {
        let setsJSON = state["sets"] as? [[String: Any]] ?? []
        let sets = setsJSON.compactMap { setJSON -> SoundboardSet? in
            guard let setIndex = jsonInt(setJSON["setIndex"]) else { return nil }
            let tiles = (setJSON["tiles"] as? [[String: Any]] ?? []).map { parseTile($0, fallbackSet: setIndex) }
            return SoundboardSet(setIndex: setIndex, tiles: tiles)
        }
        let selected = (state["selectedMirror"] as? [[String: Any]] ?? []).map { parseTile($0, fallbackSet: nil) }
        return SoundboardState(sets: sets, selectedMirror: selected, error: "")
    }

    func parseTile(_ tile: [String: Any], fallbackSet: Int?) -> SoundboardTile {
        SoundboardTile(
            setIndex: jsonInt(tile["setIndex"]) ?? fallbackSet,
            x: jsonInt(tile["x"]) ?? 0,
            y: jsonInt(tile["y"]) ?? 0,
            title: (tile["title"] as? String) ?? "Untitled",
            colorHex: (tile["colorHex"] as? String) ?? "#4b5563",
            playing: (tile["playing"] as? Bool) ?? false
        )
    }
}
