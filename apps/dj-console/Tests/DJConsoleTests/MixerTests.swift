import XCTest
@testable import DJConsole

/// Stands in for the engine: keeps the settings it is sent and answers like `/api/status`.
private final class FakeEngine: URLProtocol {
    static var state: [String: Any] = [:]
    static var sent: [(path: String, body: [String: Any])] = []
    static var refuses = false

    static func reset() {
        refuses = false
        sent = []
        let strip: [String: Any] = [
            "input": 0, "gain": 1.0, "mute": false, "mixIntoAir": true, "duckAudio": true, "inMonitor": true, "present": false,
        ]
        var strips = Array(repeating: strip, count: 3)
        strips[0]["input"] = 1
        strips[0]["present"] = true
        state = [
            "running": true, "fault": NSNull(), "monitorDevice": "Speakers", "micDevice": "Scarlett",
            "micPermission": "allowed", "micChannels": 4, "sampleRate": 48000.0, "tappedProcesses": 1,
            "programmeSilent": false, "monitor": "", "mic": "scarlett", "programmeGain": 1.0, "strips": strips,
            "clips": ["speech", "ducked", "dry"].reduce(into: [String: Any]()) {
                $0[$1] = ["gain": 1.0, "duckAudio": $1 != "dry", "state": "playing", "problem": NSNull()] as [String: Any]
            },
            "recording": ["active": false, "file": NSNull(), "seconds": 0.0, "problem": NSNull()] as [String: Any],
        ]
    }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "engine.test" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let path = request.url!.path
        var code = 200
        var answer: [String: Any] = Self.state
        if request.httpMethod == "PUT" {
            let body = (try? JSONSerialization.jsonObject(with: request.bodyData)) as? [String: Any] ?? [:]
            Self.sent.append((path, body))
            if Self.refuses {
                code = 500
            } else if path == "/api/config" {
                Self.state.merge(body) { $1 }
            } else if let player = path.split(separator: "/").last.map(String.init), Int(player) == nil {
                var clips = Self.state["clips"] as! [String: [String: Any]]
                clips[player]!.merge(body) { $1 }
                Self.state["clips"] = clips
            } else {
                var strips = Self.state["strips"] as! [[String: Any]]
                strips[Int(path.split(separator: "/").last!)!].merge(body) { $1 }
                Self.state["strips"] = strips
            }
            answer = Self.state
        } else if path == "/api/recording" {
            let start = request.httpMethod == "POST"
            if start, let body = try? JSONSerialization.jsonObject(with: request.bodyData) as? [String: Any] {
                Self.sent.append((path, body))
            }
            if Self.refuses {
                code = 409
                answer = ["error": "the disk is full"]
            } else {
                Self.state["recording"] = ["active": start, "file": "/Shows/a.caf", "seconds": 5.0, "problem": NSNull()] as [String: Any]
                answer = Self.state
            }
        } else if path.hasSuffix("/stop") {
            var clips = Self.state["clips"] as! [String: [String: Any]]
            clips[path.split(separator: "/")[2].description]!["state"] = "stopped"
            Self.state["clips"] = clips
            answer = ["state": "stopped"]
        } else if path == "/api/devices" {
            answer = ["devices": [
                ["name": "Speakers", "uid": "BuiltInSpeakerDevice", "inputChannels": 0, "outputChannels": 2],
                ["name": "Scarlett", "uid": "scarlett", "inputChannels": 4, "outputChannels": 4],
            ] as [[String: Any]]]
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: try! JSONSerialization.data(withJSONObject: answer))
        client?.urlProtocolDidFinishLoading(self)
    }
}

private extension URLRequest {
    /// URLSession hands a protocol the body as a stream.
    var bodyData: Data {
        guard let stream = httpBodyStream else { return httpBody ?? Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { data.append(buffer, count: count) }
        return data
    }
}

@MainActor
final class MixerTests: XCTestCase {
    override func setUp() async throws {
        URLProtocol.registerClass(FakeEngine.self)
        FakeEngine.reset()
    }

    override func tearDown() async throws { URLProtocol.unregisterClass(FakeEngine.self) }

    private func openMixer() async -> MixerModel {
        let mixer = MixerModel(client: EngineClient(baseURL: "http://engine.test"))
        await mixer.refresh()
        return mixer
    }

    private func settle(_ done: () -> Bool) async throws {
        for _ in 0..<100 where !done() { try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertTrue(done())
    }

    func testADraggedSliderEndsOnItsLastValueWithoutJumpingBack() async throws {
        let mixer = await openMixer()
        for step in 1...50 { mixer.setGain(0, Double(step) / 50) }
        XCTAssertEqual(mixer.status?.strips[0].gain, 1)
        mixer.setGain(0, 0.25)
        await mixer.refresh()
        XCTAssertEqual(mixer.status?.strips[0].gain, 0.25)
        try await settle { (FakeEngine.sent.last?.body["gain"] as? Double) == 0.25 }
        XCTAssertLessThan(FakeEngine.sent.count, 5, "steps in between are skipped")
    }

    func testDifferentSettingsChangedTogetherAreAllSent() async throws {
        let mixer = await openMixer()
        mixer.setMute(0, true)
        mixer.setGain(0, 0.5)
        mixer.setMusicGain(0.7)
        try await settle { FakeEngine.state["programmeGain"] as? Double == 0.7 && FakeEngine.sent.count >= 2 }
        let strip = (FakeEngine.state["strips"] as! [[String: Any]])[0]
        XCTAssertEqual(strip["mute"] as? Bool, true)
        XCTAssertEqual(strip["gain"] as? Double, 0.5)
    }

    func testARefusedChangeGoesBackAndSaysSo() async throws {
        let mixer = await openMixer()
        FakeEngine.refuses = true
        mixer.setMute(0, true)
        try await settle { !mixer.error.isEmpty && mixer.status?.strips[0].mute == false }
    }

    func testANewMicTakesTheNextInputMuted() async throws {
        let mixer = await openMixer()
        mixer.addMic()
        XCTAssertEqual(mixer.mics.map(\.strip.input), [1, 2])
        XCTAssertEqual(mixer.mics.last?.strip.mute, true)
        mixer.addMic()
        XCTAssertEqual(mixer.nextInput, 4)
        mixer.addMic()
        XCTAssertEqual(mixer.mics.count, 3, "there are only three strips")
        mixer.removeMic(0)
        XCTAssertEqual(mixer.nextInput, 1)
    }

    func testSpeakersAreNoticed() async {
        let mixer = await openMixer()
        XCTAssertTrue(mixer.usesMacSpeakers)
    }

    func testGainInDecibels() {
        XCTAssertEqual(GainScale.gain(db: 0), 1)
        XCTAssertEqual(GainScale.gain(db: -40), 0, "the bottom of the slider is off")
        XCTAssertEqual(GainScale.db(gain: 0), -40)
        XCTAssertEqual(GainScale.db(gain: GainScale.gain(db: -12.5)), -12.5, accuracy: 0.001)
        XCTAssertLessThanOrEqual(GainScale.gain(db: 12), 4, "the engine's limit")
        XCTAssertEqual(GainScale.label(db: -0.1), "0.0 dB")
        XCTAssertEqual(GainScale.label(db: 6), "+6.0 dB")
        XCTAssertEqual(GainScale.label(db: -40), "Off")
    }

    func testChecksNameWhatIsMissing() async {
        var status = (await openMixer()).status!
        XCTAssertTrue(BuiltInAudioBackend.health(status, recordingSpace: 9000).allSatisfy(\.ok))
        status.monitorDevice = nil
        status.strips[0].present = false
        status.programmeSilent = true
        XCTAssertEqual(
            BuiltInAudioBackend.health(status, recordingSpace: 60).filter { !$0.ok }.map(\.id),
            ["headphones", "mic", "music", "recording"]
        )
        XCTAssertEqual(BuiltInAudioBackend.health(nil, recordingSpace: nil).map(\.ok), [false])
    }

    func testRecordingStartsStopsAndSaysWhyItCannot() async {
        let mixer = await openMixer()
        await mixer.record(folder: "/Shows", name: "a")
        XCTAssertTrue(mixer.isRecording)
        XCTAssertEqual(FakeEngine.sent.last?.body["folder"] as? String, "/Shows")
        await mixer.stopRecording()
        XCTAssertFalse(mixer.isRecording)
        XCTAssertEqual(mixer.status?.recording.file, "/Shows/a.caf")
        FakeEngine.refuses = true
        await mixer.record(folder: "/Shows", name: "a")
        XCTAssertFalse(mixer.isRecording)
        XCTAssertEqual(mixer.error, "Recording did not start: the disk is full")
    }

    func testRecordingSpaceAndNames() {
        XCTAssertEqual(RecordingSpace.seconds(freeBytes: 200_000_000 + 288_000 * 60), 60)
        XCTAssertEqual(RecordingSpace.seconds(freeBytes: 1), 0)
        XCTAssertNil(RecordingSpace.seconds(folder: "/Volumes/not-connected"))
        XCTAssertEqual(RecordingSpace.label(3 * 3600 + 120), "3 hr 2 min")
        XCTAssertEqual(RecordingSpace.label(29 * 60 + 59), "29 min")
        XCTAssertEqual(RecordingSpace.clock(3 * 3600 + 61), "3:01:01")
        let name = RecordingSpace.fileName(title: " ", at: Date(timeIntervalSince1970: 0))
        XCTAssertNotNil(name.range(of: #"^Listening Room \d{4}-\d\d-\d\d \d\d\.\d\d$"#, options: .regularExpression))
    }

    func testClipsHaveTheirOwnLevelsAndCanBeStopped() async throws {
        let mixer = await openMixer()
        mixer.setClipGain("speech", 0.5)
        mixer.setClipDucks("ducked", false)
        XCTAssertEqual(mixer.status?.clips?["speech"]?.gain, 0.5)
        try await settle { FakeEngine.sent.count == 2 }
        XCTAssertEqual(Set(FakeEngine.sent.map(\.path)), ["/api/strips/speech", "/api/strips/ducked"])
        try await settle { mixer.status?.clips?["ducked"]?.duckAudio == false }
        await mixer.stopClip("ducked")
        XCTAssertEqual(mixer.status?.clips?["ducked"]?.isPlaying, false)
        XCTAssertEqual(mixer.status?.clips?["speech"]?.isPlaying, true)
    }

    func testAnEngineWithoutClipsStillWorks() async {
        FakeEngine.state["clips"] = nil
        let mixer = await openMixer()
        XCTAssertNotNil(mixer.status)
        mixer.setClipGain("speech", 0.5)
        XCTAssertTrue(FakeEngine.sent.isEmpty)
    }

    func testBridgeSendsClipsToWhoeverMixesTheShow() {
        let simple = BuiltInAudioBackend().clipEngine
        let bridge: [String: Any] = ["tts": ["audioDevice": "Loopback"], "services": ["local"]]
        XCTAssertFalse(BridgeClips.differ(bridge, from: ExternalAudioBackend().clipEngine))
        XCTAssertTrue(BridgeClips.differ(bridge, from: simple))

        let pointed = BridgeClips.body(bridge, engine: simple)
        XCTAssertFalse(BridgeClips.differ(pointed, from: simple))
        XCTAssertEqual((pointed["tts"] as? [String: String])?["audioDevice"], "Loopback", "kept for Advanced mode")
        XCTAssertTrue(BridgeClips.differ(pointed, from: nil))
        XCTAssertNil(BridgeClips.body(pointed, engine: nil)["audioEngine"])
        XCTAssertEqual(MpvPlayer.check(bridgeConfig: ["audioEngine": simple as Any], exists: { _ in false })?.ok, false)
    }

    func testEachModeHasItsOwnAudioPage() {
        XCTAssertEqual(ConsolePage.pages(for: .advanced), [.show, .soundboard, .ducking, .checks])
        XCTAssertEqual(ConsolePage.pages(for: .simple), [.show, .soundboard, .mixer, .checks])
    }
}
