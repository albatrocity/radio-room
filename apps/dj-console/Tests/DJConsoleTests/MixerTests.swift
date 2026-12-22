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
            } else {
                var strips = Self.state["strips"] as! [[String: Any]]
                strips[Int(path.split(separator: "/").last!)!].merge(body) { $1 }
                Self.state["strips"] = strips
            }
            answer = Self.state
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
        XCTAssertTrue(BuiltInAudioBackend.health(status).allSatisfy(\.ok))
        status.monitorDevice = nil
        status.strips[0].present = false
        status.programmeSilent = true
        XCTAssertEqual(BuiltInAudioBackend.health(status).filter { !$0.ok }.map(\.id), ["headphones", "mic", "music"])
        XCTAssertEqual(BuiltInAudioBackend.health(nil).map(\.ok), [false])
    }

    func testEachModeHasItsOwnAudioPage() {
        XCTAssertEqual(ConsolePage.pages(for: .advanced), [.show, .soundboard, .ducking, .checks])
        XCTAssertEqual(ConsolePage.pages(for: .simple), [.show, .soundboard, .mixer, .checks])
    }
}
