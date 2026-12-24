import XCTest
@testable import DJConsole

final class ServiceTests: XCTestCase {
    @MainActor
    func testStartServicesIsOfferedWhileAnythingIsDown() {
        let action = AppModel.serviceAction
        XCTAssertNil(action(.linked, true, false))
        XCTAssertEqual(action(.linked, true, true), "Start Services", "Navidrome can be down by itself")
        XCTAssertEqual(action(.linked, false, false), "Start Services", "and so can the mixer")
        XCTAssertEqual(action(.stopped, true, false), "Start Services")
        XCTAssertEqual(action(.notLinked, true, false), "Link Bridge")
        XCTAssertEqual(action(.otherRoom, true, false), "Link Bridge")
    }

    @MainActor
    func testABridgeErrorIsShownAsItsSentence() {
        let error = APIError.status(500, #"{"ok":false,"error":"Bridge is not linked to a room."}"#)
        XCTAssertEqual(AppModel.bridgeError(error), "Bridge is not linked to a room.")
        XCTAssertEqual(AppModel.bridgeError(APIError.message("Offline")), "Offline")
    }

    func testPlaybackControlsFollowTheRoom() throws {
        XCTAssertNil(RoomPlayback(["available": false]))
        let idle: [String: Any] = ["available": true, "state": "stopped", "canResume": false, "autoAdvance": false, "queued": 0, "next": NSNull()]
        var playback = try XCTUnwrap(RoomPlayback(idle))
        XCTAssertFalse(playback.canToggle, "nothing to play")
        XCTAssertFalse(playback.autoAdvance)
        playback.queued = 1
        XCTAssertTrue(playback.canToggle, "starts the queue")
        playback.state = nil
        XCTAssertFalse(playback.canToggle, "Bridge is off")
        playback = try XCTUnwrap(RoomPlayback(["available": true, "state": "paused", "canResume": true, "queued": 0]))
        XCTAssertTrue(playback.canToggle)
        XCTAssertFalse(playback.isPlaying)
    }

    func testANewMacPlaysSpotifyAndTheLibrary() {
        let services = MacSettings().bridgeBody(base: [:])["services"] as? [String]
        XCTAssertEqual(services, ["spotify", "local"])
    }

    @MainActor
    func testUpdatesWaitForTheShow() throws {
        let reason = AppModel.reasonToDelayUpdate
        XCTAssertNil(reason(false, nil, false))
        XCTAssertNotNil(reason(true, nil, false), "an engine that has not answered may be on air")
        XCTAssertEqual(reason(false, nil, true), "You are on air.")

        let updater = Updater()
        var told: [String] = []
        updater.tellWaiting = { told.append($0) }
        XCTAssertNoThrow(try updater.requireNoShow())
        XCTAssertFalse(updater.shouldPostpone())
        XCTAssertEqual(told, [])
        updater.reasonToWait = { "A recording is running." }
        XCTAssertThrowsError(try updater.requireNoShow())
        XCTAssertTrue(updater.shouldPostpone())
        XCTAssertEqual(told, ["A recording is running."])
    }

    @MainActor
    func testTheRoomLoadsOnceForEachRoomAndPerson() {
        let page = RoomWebView.Coordinator()
        let (a, b) = (URL(string: "http://web.test/rooms/a")!, URL(string: "http://web.test/rooms/b")!)
        let asks = [(a, "me"), (a, "me"), (b, "me"), (b, "me"), (b, "you"), (a, "you")]
        XCTAssertEqual(asks.map { page.needsLoad($0.0, userId: $0.1) }, [true, false, true, false, true, true])
    }

    func testSignInChallengeIsTheHashTheServerChecks() {
        // sha256("abc"), as consoleAuthController computes it.
        XCTAssertEqual(
            SignInProof(verifier: "abc").challenge,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        )
        XCTAssertEqual(SignInProof().verifier.count, 64)
        XCTAssertNotEqual(SignInProof().verifier, SignInProof().verifier)
    }

    func testParsesBothSocketEventShapes() {
        let wrapped = SocketIOClient.parseEvent(#"42["event",{"type":"INIT","data":{"id":"u1"}}]"#)
        XCTAssertEqual(wrapped?.type, "INIT")
        XCTAssertEqual(wrapped?.data["id"] as? String, "u1")
        XCTAssertEqual(SocketIOClient.parseEvent(#"42["UNAUTHORIZED",{"message":"no"}]"#)?.type, "UNAUTHORIZED")
        XCTAssertNil(SocketIOClient.parseEvent("2"))
        XCTAssertNil(SocketIOClient.parseEvent("42not json"))
    }

    func testRestartLimitOpensAgainAfterTheWindow() {
        var limit = RestartLimit()
        let start = Date()
        XCTAssertTrue(limit.allow(at: start))
        XCTAssertTrue(limit.allow(at: start))
        XCTAssertTrue(limit.allow(at: start))
        XCTAssertFalse(limit.allow(at: start.addingTimeInterval(299)))
        XCTAssertTrue(limit.allow(at: start.addingTimeInterval(301)))
    }

    func testNavidromePageSaysWhetherItHasAnAccount() {
        XCTAssertEqual(NavidromeClient.parseHasAccount(#"{\"firstTime\":true,\"x\":1}"#), false)
        XCTAssertEqual(NavidromeClient.parseHasAccount(#"{\"firstTime\":false,\"x\":1}"#), true)
        XCTAssertNil(NavidromeClient.parseHasAccount("<html></html>"))
    }

    func testNavidromeScanStatus() throws {
        let ok: [String: Any] = ["subsonic-response": ["status": "ok", "scanStatus": ["scanning": true, "count": 12]] as [String: Any]]
        XCTAssertEqual(try NavidromeClient.parseScan(ok), .init(scanning: true, count: 12))
        let refused: [String: Any] = ["subsonic-response": ["status": "failed", "error": ["code": 40, "message": "x"]] as [String: Any]]
        XCTAssertThrowsError(try NavidromeClient.parseScan(refused)) {
            XCTAssertTrue($0 is NavidromeClient.AccountError)
        }
    }

    func testFoundPathsBecomeAutomaticAndTypedPathsStay() throws {
        var config = ConsoleConfig.default()
        config.navidromeBinary = "/opt/homebrew/bin/navidrome"
        XCTAssertEqual(ConfigStore.migrateDefaults(config).navidromeBinary, "")
        config.navidromeBinary = "/Volumes/Shows/navidrome"
        XCTAssertEqual(ConfigStore.migrateDefaults(config).navidromeBinary, "/Volumes/Shows/navidrome")
    }

    func testConfigFromAnEarlierBuildStillLoads() throws {
        // `mode` and the local-remote settings are from builds that had an Advanced mode.
        let old = Data(#"{"apiBaseURL":"https://api.example.test","lastRoomId":"r1","mode":"advanced","localRemoteURL":"http://127.0.0.1:9876","localRemoteBinary":""}"#.utf8)
        let config = try JSONDecoder().decode(ConsoleConfig.self, from: old)
        XCTAssertEqual(config.lastRoomId, "r1")
        XCTAssertEqual(config.navidromeURL, "http://127.0.0.1:4533")
    }

    func testAMissingMpvFailsItsCheck() {
        XCTAssertFalse(MpvPlayer.check(bridgeConfig: [:], exists: { _ in false }).ok)
        XCTAssertTrue(MpvPlayer.check(bridgeConfig: [:], exists: { $0 == "/opt/homebrew/bin/mpv" }).ok)
    }

    func testMpvIsFoundWhereBridgeFindsIt() {
        let homebrew = { $0 == "/opt/homebrew/bin/mpv" }
        XCTAssertEqual(MpvPlayer.find(configured: "mpv", exists: homebrew), "/opt/homebrew/bin/mpv")
        XCTAssertEqual(MpvPlayer.find(configured: "/gone/mpv", exists: homebrew), "/opt/homebrew/bin/mpv")
        XCTAssertEqual(MpvPlayer.find(configured: "/custom/mpv", exists: { _ in true }), "/custom/mpv")
        XCTAssertNil(MpvPlayer.find(configured: "mpv", exists: { _ in false }))
        XCTAssertEqual(MpvPlayer.find(configured: "mpv", bundled: "/App/dj-runtime", exists: { _ in true }), "/App/dj-runtime/mpv")
    }

    func testNowPlayingComesFromBridge() {
        XCTAssertEqual(
            NowPlayingStatus(bridge: ["nowPlaying": ["title": "Song", "artist": "Artist"]]), .init(title: "Song", artist: "Artist")
        )
        XCTAssertEqual(NowPlayingStatus(bridge: ["nowPlaying": NSNull()]).title, "")
        XCTAssertEqual(NowPlayingStatus(bridge: nil).title, "")
    }

    func testEachEngineLaunchGetsANewPrivateToken() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appendingPathComponent("engine.token")
        try ConfigStore.createEngineToken(at: url)
        let first = try String(contentsOf: url, encoding: .utf8)
        try ConfigStore.createEngineToken(at: url)
        XCTAssertEqual(first.count, 64)
        XCTAssertNotEqual(first, try String(contentsOf: url, encoding: .utf8))
        let mode = try FileManager.default.attributesOfItem(atPath: url.path)[.posixPermissions] as? Int
        XCTAssertEqual(mode, 0o600)
    }
}
