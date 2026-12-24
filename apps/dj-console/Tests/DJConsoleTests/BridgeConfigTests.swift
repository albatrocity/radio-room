import XCTest
@testable import DJConsole

final class BridgeConfigTests: XCTestCase {
    private let bridge: [String: Any] = [
        "daemonId": "d1",
        "deviceToken": "token",
        "deviceIngressSecret": "secret",
        "apiBaseUrl": "https://old.example.test",
        "defaultRoomId": "old-room",
        "services": ["spotify", "local"],
        "navidrome": ["url": "http://127.0.0.1:4533", "username": "u", "password": "p", "publicUrlTagPriority": ["wcom"]] as [String: Any],
        "tts": ["audioDevice": "coreaudio/BlackHole"],
        "nowPlayingPath": "~/Now Playing.txt",
    ]

    func testSavingKeepsWhatSettingsDoesNotShow() {
        var settings = MacSettings()
        settings.apply(bridge: bridge)
        settings.serviceSpotify = false
        let body = settings.bridgeBody(base: bridge)
        XCTAssertEqual(body["services"] as? [String], ["local"])
        XCTAssertEqual((body["navidrome"] as? [String: Any])?["publicUrlTagPriority"] as? [String], ["wcom"])
        for key in ["daemonId", "deviceToken", "deviceIngressSecret", "apiBaseUrl", "defaultRoomId", "nowPlayingPath"] {
            XCTAssertEqual(body[key] as? String, bridge[key] as? String, key)
        }
        XCTAssertEqual((body["tts"] as? [String: String])?["audioDevice"], "coreaudio/BlackHole", "Audio Hijack setups use it")
    }

    @MainActor
    func testPointingAtARoomSetsOnlyTheRoomServerAndSources() {
        let body = AppModel.point(bridge, at: "new-room", apiBaseURL: "https://new.example.test", sources: ["youtube"])
        var expected = bridge
        expected["defaultRoomId"] = "new-room"
        expected["apiBaseUrl"] = "https://new.example.test"
        expected["services"] = ["youtube"]
        XCTAssertTrue((body as NSDictionary).isEqual(to: expected))
    }

    @MainActor
    func testPointingAgainChangesNothing() {
        let same = AppModel.point(bridge, at: "old-room", apiBaseURL: "https://old.example.test", sources: nil)
        XCTAssertTrue((same as NSDictionary).isEqual(to: bridge), "so Bridge is not restarted")
    }

    @MainActor
    func testBridgeIsToldWhatItNeedsWhenItStarts() {
        let environment = ProcessSupervisor.bridgeEnvironment(folder: "/App/bridge-daemon", path: "/usr/bin", runtime: "/App")
        XCTAssertEqual(environment["BRIDGE_PACKAGE_ROOT"], "/App/bridge-daemon")
        XCTAssertEqual(environment["BRIDGE_BUNDLED_BIN_DIR"], "/App")
        XCTAssertEqual(environment["PATH"], "/opt/homebrew/bin:/usr/local/bin:/usr/bin")
        XCTAssertEqual(environment["BRIDGE_AUDIO_ENGINE_URL"], "http://127.0.0.1:18767")
        XCTAssertEqual(environment["BRIDGE_AUDIO_ENGINE_TOKEN_FILE"], ConfigStore.engineTokenURL.path)
        XCTAssertNil(ProcessSupervisor.bridgeEnvironment(folder: "/x", runtime: nil)["BRIDGE_BUNDLED_BIN_DIR"])
        XCTAssertNil(environment["BRIDGE_SPOTIFY_PLAYER"], "Bridge then uses Chrome")
        XCTAssertEqual(
            ProcessSupervisor.bridgeEnvironment(folder: "/x", spotifyPlayer: "/App/Player")["BRIDGE_SPOTIFY_PLAYER"], "/App/Player"
        )
    }

    func testABridgeStartedByAnotherProgramFailsItsCheck() {
        let check = { (config: [String: Any]) in
            AudioHealth.items(engine: nil, recordingSpace: nil, bridgeConfig: config).first { $0.id == "tts" }
        }
        XCTAssertEqual(check(bridge)?.ok, false)
        XCTAssertEqual(check(bridge.merging(["audioEngine": BridgeClips.engine]) { $1 })?.ok, true)
        XCTAssertNil(AudioHealth.items(engine: nil, recordingSpace: nil, bridgeConfig: nil).first { $0.id == "tts" })
    }
}
