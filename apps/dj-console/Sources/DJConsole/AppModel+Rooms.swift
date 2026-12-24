import Foundation

/// Creating, choosing, and changing rooms.
extension AppModel {
    func refreshLists() async {
        do {
            shows = try await api.readyShows()
        } catch {
            shows = []
        }
        do {
            rooms = try await api.listRooms()
        } catch {
            // Keep the last successful list if this refresh fails.
        }
        await refreshServiceLinks()
    }

    func createAndStart() async {
        busy = true
        errorMessage = ""
        defer { busy = false }
        do {
            let room = try await api.createRadioBridgeRoom(
                title: roomTitle,
                showId: selectedShowId.isEmpty ? nil : selectedShowId,
                sources: selectedSources,
                isPublic: newRoomPublic
            )
            try await attach(room: room)
            // A new room is a new show, so hear everything once first.
            if !mixer.isOnAir {
                soundCheck.reset()
                page = .checks
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func attachExisting(_ room: CreatedRoom) async {
        busy = true
        errorMessage = ""
        defer { busy = false }
        do {
            try await attach(room: room)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func setShowRoomView(_ show: Bool) {
        config.showRoomView = show
        saveConfig()
        if !show { socket.disconnect() }
    }

    func refreshCurrentRoom() async {
        guard !config.lastRoomId.isEmpty else { return }
        do {
            let room = try await api.getRoom(id: config.lastRoomId)
            roomPublic = room.isPublic
            if !room.title.isEmpty {
                config.lastRoomTitle = room.title
            }
        } catch APIError.status(let code, _) where code == 404 {
            config.lastRoomId = ""
            config.lastRoomTitle = ""
            saveConfig()
            showWizard = true
            errorMessage = "The last room is gone. Create or choose another."
        } catch {
            // Keep the current room if the lookup failed for another reason.
        }
    }

    func deleteRoom(id: String) async {
        busy = true
        errorMessage = ""
        defer { busy = false }
        do {
            try await api.deleteRoom(id: id)
            rooms.removeAll { $0.id == id }
            if config.lastRoomId == id {
                config.lastRoomId = ""
                config.lastRoomTitle = ""
                saveConfig()
                showWizard = true
            }
            statusMessage = "Room deleted"
            await refreshLists()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func attach(room: CreatedRoom) async throws {
        config.lastRoomId = room.id
        config.lastRoomTitle = room.title
        roomPublic = room.isPublic
        saveConfig()
        let warning = try await bringUp(roomId: room.id, sources: selectedSources)
        await refreshCurrentRoom()
        sourcesEdited = false
        showWizard = false
        report(warning, success: "Linked \(room.title)")
    }

    func setRoomPublic(_ isPublic: Bool) async {
        guard !config.lastRoomId.isEmpty else { return }
        let previous = roomPublic
        roomPublic = isPublic
        do {
            try await withRoomSocket(roomId: config.lastRoomId) {
                try await socket.request(
                    "SET_ROOM_SETTINGS",
                    payload: ["public": isPublic],
                    success: "ROOM_SETTINGS_UPDATED",
                    failures: ["ERROR_OCCURRED"],
                    timeout: 8
                )
            }
            statusMessage = isPublic ? "Listed in lobby" : "Hidden from lobby"
        } catch {
            roomPublic = previous
            errorMessage = error.localizedDescription
        }
    }

    func refreshPlayback() async {
        guard user != nil, !config.lastRoomId.isEmpty else { return assign(\.playback, nil) }
        guard !controllingPlayback else { return }
        let room = config.lastRoomId
        let asked = playbackChanges
        // Keep the last answer when the server cannot be reached for a moment.
        guard let answer = try? await api.playback(roomId: room) else { return }
        // A press or a change of room while waiting makes this answer old.
        guard asked == playbackChanges, !controllingPlayback, room == config.lastRoomId else { return }
        assign(\.playback, answer)
    }

    func togglePlayback() async {
        await controlPlayback(["action": playback?.isPlaying == true ? "pause" : "play"])
    }

    func skipTrack() async { await controlPlayback(["action": "skip"]) }

    func setAutoAdvance(_ on: Bool) async {
        playback?.autoAdvance = on
        await controlPlayback(["autoAdvance": on])
    }

    private func controlPlayback(_ change: [String: Any]) async {
        guard !controllingPlayback else { return }
        controllingPlayback = true
        playbackChanges += 1
        errorMessage = ""
        let room = config.lastRoomId
        do {
            let answer = try await api.controlPlayback(roomId: room, change)
            controllingPlayback = false
            if room == config.lastRoomId { assign(\.playback, answer) }
        } catch {
            errorMessage = Self.bridgeError(error)
            controllingPlayback = false
            await refreshPlayback()
        }
    }

    /// Run a control action as the signed-in admin. The connection stays open only while the room view
    /// does, because closing it would drop this user from the room they are looking at (ADR 0278).
    func withRoomSocket(roomId: String, _ action: () async throws -> Void) async throws {
        guard let user else { throw APIError.message("Sign in first") }
        defer {
            if !config.showRoomView { socket.disconnect() }
        }
        try await socket.join(apiBase: api.apiBaseURL, roomId: roomId, userId: user.id, username: user.name)
        try await action()
    }
}
