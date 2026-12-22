import XCTest
@testable import DJConsole

final class ServiceTests: XCTestCase {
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

    private func snapshot(_ status: [String: Any], tiles: Bool = false) -> DaemonSnapshot {
        DaemonSnapshot(status: status, ducking: .success([:]), soundboardHasTiles: tiles)
    }

    func testFarragoIsOnlyHealthyWhenItAnswers() {
        let now = Date()
        var probe = FarragoProbe()
        let silent = snapshot(["last_farrago_message_at_ms": NSNull()])
        XCTAssertTrue(probe.shouldPing(silent, now: now))
        XCTAssertFalse(probe.shouldPing(silent, now: now.addingTimeInterval(2)))
        XCTAssertTrue(probe.result(appRunning: true, silent, now: now.addingTimeInterval(2)).ok, "an answer may still come")
        XCTAssertFalse(probe.result(appRunning: true, silent, now: now.addingTimeInterval(10)).ok)
        XCTAssertFalse(probe.result(appRunning: false, silent, now: now).ok)

        let heard = snapshot(["last_farrago_message_at_ms": now.timeIntervalSince1970 * 1000])
        XCTAssertTrue(probe.result(appRunning: true, heard, now: now.addingTimeInterval(20)).ok)
        XCTAssertFalse(probe.result(appRunning: true, heard, now: now.addingTimeInterval(120)).ok)
    }

    func testAnOlderPackFallsBackToTheTilesItHas() {
        let now = Date()
        var probe = FarragoProbe()
        _ = probe.shouldPing(snapshot([:]), now: now)
        let later = now.addingTimeInterval(60)
        XCTAssertTrue(probe.result(appRunning: true, snapshot([:], tiles: true), now: later).ok)
        XCTAssertFalse(probe.result(appRunning: true, snapshot([:]), now: later).ok)
    }

    func testFoundPathsBecomeAutomaticAndTypedPathsStay() throws {
        var config = ConsoleConfig.default()
        config.navidromeBinary = "/opt/homebrew/bin/navidrome"
        config.localRemoteBinary = "/Volumes/Shows/local-remote"
        let next = ConfigStore.migrateDefaults(config)
        XCTAssertEqual(next.navidromeBinary, "")
        XCTAssertEqual(next.localRemoteBinary, "/Volumes/Shows/local-remote")
    }

    func testConfigFromAnEarlierBuildStillLoads() throws {
        let old = Data(#"{"apiBaseURL":"https://api.example.test","lastRoomId":"r1"}"#.utf8)
        let config = try JSONDecoder().decode(ConsoleConfig.self, from: old)
        XCTAssertEqual(config.lastRoomId, "r1")
        XCTAssertEqual(config.navidromeURL, "http://127.0.0.1:4533")
    }

    func testMpvIsCheckedOnlyWhenSomethingPlaysThroughIt() {
        let nothing: [String: Any] = ["services": ["spotify"], "tts": [:] as [String: Any]]
        XCTAssertNil(MpvPlayer.check(bridgeConfig: nothing, exists: { _ in false }))
        XCTAssertEqual(MpvPlayer.check(bridgeConfig: ["services": ["local"]], exists: { _ in false })?.ok, false)
        XCTAssertEqual(MpvPlayer.check(bridgeConfig: ["tts": ["audioDevice": "x"]], exists: { _ in false })?.ok, false)
    }

    func testMpvIsFoundWhereBridgeFindsIt() {
        let homebrew = { $0 == "/opt/homebrew/bin/mpv" }
        XCTAssertEqual(MpvPlayer.find(configured: "mpv", exists: homebrew), "/opt/homebrew/bin/mpv")
        XCTAssertEqual(MpvPlayer.find(configured: "/gone/mpv", exists: homebrew), "/opt/homebrew/bin/mpv")
        XCTAssertEqual(MpvPlayer.find(configured: "/custom/mpv", exists: { _ in true }), "/custom/mpv")
        XCTAssertNil(MpvPlayer.find(configured: "mpv", exists: { _ in false }))
        XCTAssertEqual(MpvPlayer.find(configured: "mpv", bundled: "/App/dj-runtime", exists: { _ in true }), "/App/dj-runtime/mpv")
    }

    func testNowPlayingComesFromBridgeWhileItRuns() {
        let watcherOff: [String: Any] = ["now_playing": ["title": NSNull(), "artist": NSNull()]]
        let bridge: [String: Any] = ["nowPlaying": ["title": "Song", "artist": "Artist"]]
        XCTAssertEqual(NowPlayingStatus(localRemote: watcherOff, bridge: bridge), .init(title: "Song", artist: "Artist"))
        XCTAssertEqual(NowPlayingStatus(localRemote: watcherOff, bridge: ["nowPlaying": NSNull()]).title, "")
        let watcher: [String: Any] = ["now_playing": ["title": "Watched", "artist": "A"]]
        XCTAssertEqual(NowPlayingStatus(localRemote: watcher, bridge: nil).title, "Watched")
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
