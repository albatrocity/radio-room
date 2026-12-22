import AppKit

/// Going on air in Simple mode. The engine holds the connection, and this starts, ends, and watches it.
extension AppModel {
    var station: StationAddress? { StationAddress(config.stationAddress) }

    /// `force` is the co-host's answer after being told that someone may already be on air.
    func goLive(force: Bool = false) async {
        guard !goingLive, !mixer.isOnAir else { return }
        goingLive = true
        defer { goingLive = false }
        mixer.error = ""
        do {
            guard let station, let password = try passwords.password(for: station) else {
                editingStation = true
                return
            }
            try await mixer.goLive(station, password: password, name: stationName, force: force)
            wantsBroadcast = true
            // A show is always recorded. A recording that cannot start says so and does not stop the show.
            if !mixer.isRecording { await toggleRecording() }
        } catch let refusal as EngineClient.StationBusy {
            busyStation = refusal.why
        } catch {
            mixer.error = "Not on air: \(error.localizedDescription)"
        }
    }

    /// The recording goes on until it is stopped too.
    func endBroadcast() async {
        wantsBroadcast = false
        await mixer.endBroadcast()
    }

    func saveStation(_ address: StationAddress, password: String) throws {
        if !password.isEmpty { try passwords.save(password, for: address) }
        config.stationAddress = address.label
        saveConfig()
    }

    /// Put a crashed engine back on air. It never saves the password, so it cannot do this by itself.
    func resumeBroadcast() async {
        guard wantsBroadcast, let station else { return }
        do {
            guard let password = try passwords.password(for: station) else {
                throw APIError.message("The station password is missing")
            }
            try await mixer.goLive(station, password: password, name: stationName, resume: true)
        } catch {
            errorMessage = "You are off air, and the app could not reconnect: \(error.localizedDescription)"
        }
    }

    /// Called on every poll. A reopened app finds the engine still on air here.
    func watchBroadcast(_ broadcast: EngineStatus.Broadcast?) {
        // A restarted engine is off air until it is told to go back on.
        if let broadcast, !restartingEngine { wantsBroadcast = broadcast.isOn }
        let troubled = wantsBroadcast && broadcast?.problems.isEmpty != true
        // Someone hosting is often in another app, so bounce the Dock icon until they look.
        if troubled, !broadcastTroubled { NSApp?.requestUserAttention(.criticalRequest) }
        broadcastTroubled = troubled
    }

    private var stationName: String { config.lastRoomTitle.trimmed.ifEmpty("Listening Room") }
}
