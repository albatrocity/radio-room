import XCTest
@testable import DJConsole

final class DaemonConfigTests: XCTestCase {
    private let backend = ExternalAudioBackend()
    private let localRemote: [String: Any] = [
        "redisUrl": "redis://keep",
        "roomId": "old-room",
        "httpListen": "127.0.0.1:9876",
        "platformApiBaseUrl": "https://old.example.test",
        "deviceIngressSecret": "secret",
        "features": [
            "osc": ["enabled": true, "host": "127.0.0.1", "port": 8090, "futureKey": "keep"],
            "bridge": ["enabled": false, "autoConnect": true, "nodePath": "/custom/node"],
        ] as [String: Any],
    ]

    private func feature(_ body: [String: Any], _ name: String) -> [String: Any] {
        (body["features"] as? [String: Any])?[name] as? [String: Any] ?? [:]
    }

    func testSavingKeepsKeysThisAppDoesNotKnow() {
        var settings = MacSettings()
        settings.apply(localRemote: localRemote, defaultAPI: "")
        settings.oscPort = 9000
        let body = settings.localRemoteBody(base: localRemote, backend: backend)
        XCTAssertEqual(body["redisUrl"] as? String, "redis://keep")
        XCTAssertEqual(feature(body, "osc")["futureKey"] as? String, "keep")
        XCTAssertEqual(feature(body, "osc")["port"] as? Int, 9000)
        XCTAssertEqual(feature(body, "bridge")["nodePath"] as? String, "/custom/node")
    }

    func testAnOldPackWithoutDuckingIsNotGivenAny() {
        var settings = MacSettings()
        settings.apply(localRemote: localRemote, defaultAPI: "")
        let features = settings.localRemoteBody(base: localRemote, backend: backend)["features"] as? [String: Any]
        XCTAssertNil(features?["ducking"])
    }

    func testBridgeConfigSurvivesALoadAndSave() {
        let bridge: [String: Any] = [
            "daemonId": "d1",
            "services": ["spotify", "local"],
            "navidrome": ["url": "http://127.0.0.1:4533", "username": "u", "password": "p", "publicUrlTagPriority": ["wcom"]] as [String: Any],
            "tts": ["audioDevice": "coreaudio/BlackHole"],
        ]
        var settings = MacSettings()
        settings.apply(bridge: bridge)
        let body = settings.bridgeBody(base: bridge, backend: backend)
        XCTAssertEqual(body["daemonId"] as? String, "d1")
        XCTAssertEqual(Set(body["services"] as? [String] ?? []), ["spotify", "local"])
        XCTAssertEqual((body["navidrome"] as? [String: Any])?["publicUrlTagPriority"] as? [String], ["wcom"])
        XCTAssertEqual((body["tts"] as? [String: String])?["audioDevice"], "coreaudio/BlackHole")
    }

    @MainActor
    func testPointingAtARoomSetsRoomServerAndBridgeOnly() {
        let body = AppModel.point(localRemote, at: "new-room", apiBaseURL: "https://new.example.test")
        XCTAssertEqual(body["roomId"] as? String, "new-room")
        XCTAssertEqual(body["platformApiBaseUrl"] as? String, "https://new.example.test")
        XCTAssertEqual(body["deviceIngressSecret"] as? String, "secret")
        XCTAssertEqual(feature(body, "bridge")["enabled"] as? Bool, true)
        XCTAssertEqual(feature(body, "bridge")["nodePath"] as? String, "/custom/node")
        XCTAssertEqual(feature(body, "bridge")["daemonPath"] as? String, "bridge-daemon/daemon.cjs")
    }

    @MainActor
    func testPointingAgainChangesNothing() {
        let once = AppModel.point(localRemote, at: "r", apiBaseURL: "https://new.example.test")
        let twice = AppModel.point(once, at: "r", apiBaseURL: "https://new.example.test/")
        XCTAssertTrue((once as NSDictionary).isEqual(to: twice))
    }

    @MainActor
    func testOnlyAPackThatNeedsTheSecretAsksForIt() {
        XCTAssertTrue(AppModel.hasIngressSecret(localRemote))
        XCTAssertTrue(AppModel.hasIngressSecret(["roomId": "r"]), "older pack")
        XCTAssertFalse(AppModel.hasIngressSecret(["deviceIngressSecret": ""]))
    }
}
