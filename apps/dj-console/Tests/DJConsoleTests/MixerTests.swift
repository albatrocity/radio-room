import XCTest
@testable import DJConsole

/// Stands in for the engine: keeps the settings it is sent and answers like `/api/status`.
private final class FakeEngine: URLProtocol {
    static var state: [String: Any] = [:]
    static var sent: [(path: String, body: [String: Any])] = []
    static var refuses = false
    static var stationBusy = false
    static var devices: [[String: Any]] = []

    static func reset() {
        refuses = false
        stationBusy = false
        sent = []
        devices = [
            ["name": "Speakers", "uid": "BuiltInSpeakerDevice", "inputChannels": 0, "outputChannels": 2],
            ["name": "Scarlett", "uid": "scarlett", "inputChannels": 4, "outputChannels": 4],
        ]
        let strip: [String: Any] = [
            "input": 0, "gain": 1.0, "mute": false, "mixIntoAir": true, "duckAudio": true, "inMonitor": true, "present": false,
        ]
        var strips = Array(repeating: strip, count: 3)
        strips[0]["input"] = 1
        strips[0]["present"] = true
        state = [
            "running": true, "fault": NSNull(), "monitorDevice": "Speakers", "micDevice": "Scarlett",
            "micPermission": "allowed", "micChannels": 4, "sampleRate": 48000.0, "tappedProcesses": 1,
            "bufferFrames": 128, "desk": false, "deskInterface": "", "deskOutput": 1, "deskReturn": 0, "playerChannels": 2,
            "programmeSilent": false, "monitor": "", "mic": "scarlett", "programmeGain": 1.0, "programmeMute": false, "strips": strips,
            "clips": ["speech", "ducked", "dry"].reduce(into: [String: Any]()) {
                $0[$1] = ["gain": 1.0, "mute": false, "duckAudio": $1 != "dry", "state": "playing", "problem": NSNull()] as [String: Any]
            },
            "recording": ["active": false, "file": NSNull(), "seconds": 0.0, "problem": NSNull()] as [String: Any],
            "broadcast": broadcast("off"),
            "ducking": defaultDucking,
            "loudness": ["maximize": false, "thresholdDb": -3.3, "ceilingDb": -0.6] as [String: Any],
        ]
    }

    static let defaultDucking: [String: Any] = [
        "enabled": true, "thresholdDb": -31.5, "maxReductionDb": 40.0, "releaseMs": 1714.0,
        "attackMs": 2.9, "ratio": 100.0, "kneeDb": 6.0, "lowCutHz": 80.0,
    ]

    static func broadcast(_ state: String, listeners: Any = NSNull(), problems: [String] = []) -> [String: Any] {
        ["state": state, "seconds": 5.0, "drops": 0, "listeners": listeners, "title": "", "problems": problems]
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
            } else if path == "/api/loudness" {
                Self.state["loudness"] = (Self.state["loudness"] as! [String: Any]).merging(body) { $1 }
            } else if path == "/api/ducking" {
                var ducking = body["reset"] as? Bool == true ? Self.defaultDucking : Self.state["ducking"] as! [String: Any]
                ducking.merge(body.filter { $0.key != "reset" }) { $1 }
                Self.state["ducking"] = ducking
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
        } else if path == "/api/broadcast" {
            let body = (try? JSONSerialization.jsonObject(with: request.bodyData)) as? [String: Any] ?? [:]
            if request.httpMethod == "POST" { Self.sent.append((path, body)) }
            if Self.stationBusy, body["force"] as? Bool == false {
                code = 409
                answer = ["error": "someone is on air", "canForce": true]
            } else if Self.refuses {
                code = 409
                answer = ["error": "wrong password", "canForce": false]
            } else {
                Self.state["broadcast"] = Self.broadcast(request.httpMethod == "POST" ? "live" : "off")
                answer = Self.state
            }
        } else if path == "/api/broadcast/check" {
            Self.sent.append((path, (try? JSONSerialization.jsonObject(with: request.bodyData)) as? [String: Any] ?? [:]))
            if Self.stationBusy || Self.refuses {
                code = 409
                answer = ["error": Self.refuses ? "wrong password" : "someone is on air", "canForce": !Self.refuses]
            }
        } else if path.hasSuffix("/stop") {
            var clips = Self.state["clips"] as! [String: [String: Any]]
            clips[path.split(separator: "/")[2].description]!["state"] = "stopped"
            Self.state["clips"] = clips
            answer = ["state": "stopped"]
        } else if path == "/api/devices" {
            answer = ["devices": Self.devices]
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

    func testDuckingIsChangedAndReset() async throws {
        let mixer = await openMixer()
        mixer.setDucking(\.maxReductionDb, "maxReductionDb", 12)
        mixer.setDucking(\.enabled, "enabled", false)
        XCTAssertEqual(mixer.status?.ducking?.maxReductionDb, 12, "shown at once")
        try await settle { (FakeEngine.state["ducking"] as? [String: Any])?["enabled"] as? Bool == false }
        mixer.setDucking(\.thresholdDb, "thresholdDb", -20)
        mixer.resetDucking()
        try await settle { mixer.status?.ducking?.enabled == true }
        XCTAssertEqual(mixer.status?.ducking?.thresholdDb, -31.5, "a change still waiting does not undo the reset")
        XCTAssertEqual(mixer.status?.ducking?.maxReductionDb, 40)
    }

    func testMaximizeIsTurnedOnAndAdjusted() async throws {
        let mixer = await openMixer()
        XCTAssertEqual(mixer.status?.loudness?.raisedDb ?? 0, 2.7, accuracy: 0.001)
        mixer.setLoudness(\.maximize, "maximize", true)
        mixer.setLoudness(\.thresholdDb, "thresholdDb", -5)
        XCTAssertEqual(mixer.status?.loudness?.thresholdDb, -5, "shown at once")
        try await settle { (FakeEngine.state["loudness"] as? [String: Any])?["thresholdDb"] as? Double == -5 }
        XCTAssertEqual((FakeEngine.state["loudness"] as? [String: Any])?["maximize"] as? Bool, true)
    }

    func testAnEngineWithoutTheNewerSettingsStillWorks() async throws {
        FakeEngine.state["loudness"] = nil
        FakeEngine.state["ducking"] = nil
        let mixer = await openMixer()
        XCTAssertNotNil(mixer.status)
        let old = Data(#"{"programmeDb":-20,"airDb":-20,"gainReductionDb":0,"strips":[]}"#.utf8)
        XCTAssertEqual(try JSONDecoder().decode(EngineLevels.self, from: old).limited, 0)
    }

    func testUpdatesWaitForARecording() async throws {
        let mixer = await openMixer()
        let reason = { AppModel.reasonToDelayUpdate(engineRunning: true, engine: mixer.status, goingLive: false) }
        XCTAssertNil(reason())
        FakeEngine.state["recording"] = ["active": true, "seconds": 1]
        await mixer.refresh()
        XCTAssertEqual(reason(), "A recording is running.")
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

    func testAMicKeepsItsNameUntilItIsRemoved() async throws {
        let mixer = await openMixer()
        XCTAssertEqual(mixer.mics.first?.strip.title, "Mic 1")
        mixer.setName(0, " Host ")
        XCTAssertEqual(mixer.mics.first?.strip.title, "Host")
        try await settle { (FakeEngine.state["strips"] as? [[String: Any]])?[0]["name"] as? String == "Host" }
        XCTAssertTrue(mixer.sidechain.hasPrefix("Host, "))
        mixer.setInput(0, 3)
        XCTAssertEqual(mixer.mics.first?.strip.title, "Host", "it goes with the person, not the input")
        mixer.setName(0, "")
        XCTAssertEqual(mixer.mics.first?.strip.title, "Mic 3")
        mixer.setName(0, "Guest")
        mixer.removeMic(0)
        mixer.addMic()
        XCTAssertEqual(mixer.mics.first?.strip.title, "Mic 1", "a new mic starts without the old name")
        // Nothing may still be on its way when the next test starts.
        try await settle {
            let strip = (FakeEngine.state["strips"] as? [[String: Any]])?[0]
            return strip?["name"] as? String == "" && strip?["input"] as? Int == 1
        }
    }

    func testSpeakersAreNoticed() async {
        let mixer = await openMixer()
        XCTAssertTrue(mixer.usesMacSpeakers)
    }

    func testGainInDecibels() {
        XCTAssertEqual(GainScale.gain(db: 0), 1)
        XCTAssertEqual(GainScale.gain(db: -60), 0, "the bottom of the fader is off")
        XCTAssertEqual(GainScale.db(gain: 0), -60)
        XCTAssertEqual(GainScale.db(gain: GainScale.gain(db: -12.5)), -12.5, accuracy: 0.001)
        XCTAssertLessThanOrEqual(GainScale.gain(db: 12), 4, "the engine's limit")
        XCTAssertEqual(GainScale.label(db: -0.1), "-0.1")
        XCTAssertEqual(GainScale.label(db: -0.01), "0.0")
        XCTAssertEqual(GainScale.label(db: 6), "+6.0")
        XCTAssertEqual(GainScale.label(db: -60), "-∞")
    }

    func testTheFaderGivesTheUsefulLevelsMostOfItsTravel() {
        XCTAssertEqual([-60, 0, 12].map(GainScale.position), [0, 0.78, 1])
        for db in stride(from: -60.0, through: 12, by: 0.7) {
            XCTAssertEqual(GainScale.db(position: GainScale.position(db: db)), db, accuracy: 0.001)
        }
        XCTAssertEqual(GainScale.position(db: -120), 0)
        XCTAssertEqual(GainScale.db(position: 2), 12)
    }

    func testStripTextIsReadable() {
        /// WCAG contrast. 4.5 is the least for small text.
        func light(_ hex: String) -> Double {
            let value = Int(hex.dropFirst(), radix: 16)!
            let parts = [value >> 16, value >> 8 & 0xFF, value & 0xFF].map { part -> Double in
                let c = Double(part) / 255
                return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]
        }
        /// A strip's tint over the page's own color.
        func tinted(_ hex: String, over base: Int) -> String {
            let value = Int(hex.dropFirst(), radix: 16)!
            return "#" + [16, 8, 0].map { shift in
                String(format: "%02X", Int(Double(value >> shift & 0xFF) * StripColor.tint + Double(base) * (1 - StripColor.tint)))
            }.joined()
        }
        for color in [StripColor.mic, StripColor.music, StripColor.speech, StripColor.soundboard, StripColor.clips] {
            XCTAssertGreaterThan((light(tinted(color, over: 0xFF)) + 0.05) / 0.05, 12, "\(color) in light mode")
            XCTAssertGreaterThan(1.05 / (light(tinted(color, over: 0x1E)) + 0.05), 9, "\(color) in dark mode")
        }
        for color in [StripColor.mute, StripColor.monitor] {
            XCTAssertGreaterThan(1.05 / (light(color) + 0.05), 4.5, color)
        }
        XCTAssertGreaterThan((light(StripColor.duck) + 0.05) / 0.05, 7)
    }

    func testTypedValues() {
        let typed = ["-6": -6, "+1.5 dB": 1.5, "−3,5": -3.5, ".5": 0.5, "80 Hz": 80, "4:1": 4, "-inf": -Double.infinity]
        for (text, number) in typed { XCTAssertEqual(NumberField.number(text), number, text) }
        XCTAssertNil(NumberField.number("loud"))
        XCTAssertEqual(GainScale.gain(db: -.infinity), 0)
        XCTAssertEqual(["1.7 s", "250", "2.9 ms"].map(Parameter.milliseconds), [1700, 250, 2.9])
    }

    func testKnobsKeepToTheirRange() {
        let attack = Parameter(title: "Attack", range: 0.1...200, step: 0.1, normal: 2.9, isLog: true) { "\($0)" }
        XCTAssertEqual(attack.value(at: 0), 0.1, accuracy: 0.001)
        XCTAssertEqual(attack.value(at: 1), 200, accuracy: 0.001)
        XCTAssertEqual(attack.value(at: attack.position(2.9)), 2.9, accuracy: 0.001)
        XCTAssertEqual(attack.rounded(900), 200)
    }

    func testPeaksHoldThenFallButTheHighestStaysUntilCleared() {
        let levels = MixerLevels()
        let start = Date()
        func play(_ db: Double, after seconds: Double) {
            var next = EngineLevels()
            next.strips = [db]
            levels.update(next, at: start.addingTimeInterval(seconds))
        }
        play(-3, after: 0)
        play(-30, after: 1)
        XCTAssertEqual(levels.peaks[.mic(0)]?.line, -3)
        play(-30, after: 2)
        XCTAssertEqual(levels.peaks[.mic(0)]?.line, -30)
        XCTAssertEqual(levels.peaks[.mic(0)]?.top, -3)
        levels.clearPeaks()
        play(-30, after: 2.1)
        XCTAssertEqual(levels.peaks[.mic(0)]?.top, -30)
    }

    /// The same numbers as `soft_knee_gain_reduction_db` in compressor.rs.
    func testTheDuckersCurveMatchesTheEngine() {
        var ducking = EngineStatus.Ducking.normal
        XCTAssertEqual(ducking.reduction(at: -60), 0)
        XCTAssertEqual(ducking.reduction(at: -31.5), 0.7425, accuracy: 0.0001)
        XCTAssertEqual(ducking.reduction(at: -11.5), 19.8, accuracy: 0.0001)
        ducking.maxReductionDb = 12
        ducking.kneeDb = 0
        XCTAssertEqual(ducking.reduction(at: -11.5), 12)
        XCTAssertEqual(ducking.reduction(at: -31.5), 0)
    }

    func testMusicAndClipsCanBeMuted() async throws {
        let mixer = await openMixer()
        mixer.setMusicMute(true)
        mixer.setClipMute("speech", true)
        XCTAssertEqual(mixer.status?.programmeMute, true, "shown at once")
        try await settle {
            FakeEngine.state["programmeMute"] as? Bool == true
                && (FakeEngine.state["clips"] as! [String: [String: Any]])["speech"]!["mute"] as? Bool == true
        }
        XCTAssertEqual(FakeEngine.state["programmeGain"] as? Double, 1, "its level is kept")
    }

    func testProblemsSayWhereToFixThem() async {
        let mixer = await openMixer()
        XCTAssertEqual(mixer.problems(recordingSpace: 9000).map(\.fix), [.setup], "only the speakers")
        FakeEngine.state["monitorDevice"] = "Scarlett"
        FakeEngine.state["micPermission"] = "denied"
        FakeEngine.state["dropouts"] = 2
        await mixer.refresh()
        XCTAssertEqual(mixer.problems(recordingSpace: 60).map(\.fix), [.recordingFolder, .privacy("Privacy_Microphone"), .setup])
        FakeEngine.state["recording"] = ["active": true, "seconds": 1]
        await mixer.refresh()
        XCTAssertNil(mixer.problems(recordingSpace: 60).first?.fix, "the folder stays as it is during a recording")
        XCTAssertEqual(mixer.sidechain, "Mic 1, Speech, VM + Themes")
    }

    func testChecksNameWhatIsMissing() async {
        var status = (await openMixer()).status!
        XCTAssertTrue(AudioHealth.health(status, recordingSpace: 9000).allSatisfy(\.ok))
        status.monitorDevice = nil
        status.strips[0].present = false
        status.programmeSilent = true
        XCTAssertEqual(
            AudioHealth.health(status, recordingSpace: 60).filter { !$0.ok }.map(\.id),
            ["headphones", "mic", "music", "recording"]
        )
        XCTAssertEqual(AudioHealth.health(nil, recordingSpace: nil).map(\.ok), [false])
    }

    func testAMicAndTheHardwareMixersReturnCannotShareAnInput() async throws {
        let mixer = await openMixer()
        XCTAssertFalse(mixer.usesDesk)
        XCTAssertTrue(mixer.usesMacSpeakers)
        mixer.setDesk(true)
        mixer.setDeskInterface("scarlett")
        XCTAssertFalse(mixer.usesMacSpeakers)
        XCTAssertEqual(mixer.deskInterfaces.map(\.uid), ["scarlett"], "speakers have no way back")
        XCTAssertEqual(mixer.deskOutputs, [1, 3])
        XCTAssertEqual(mixer.deskReturns, [3], "mic 1 is on the first pair")
        mixer.setDeskReturn(3)
        mixer.addMic()
        XCTAssertEqual(mixer.mics.map(\.strip.input), [1, 2])
        XCTAssertNil(mixer.nextInput, "3 and 4 carry the mix")
        try await settle { FakeEngine.state["deskReturn"] as? Int == 3 && FakeEngine.state["desk"] as? Bool == true }
    }

    func testAHardwareMixerThatSendsNothingBackFailsItsCheck() async {
        var status = (await openMixer()).status!
        status.desk = true
        XCTAssertTrue(AudioHealth.health(status, recordingSpace: 9000).allSatisfy(\.ok))
        status.deskSilent = true
        XCTAssertEqual(AudioHealth.health(status, recordingSpace: 9000).filter { !$0.ok }.map(\.id), ["desk"])
    }

    func testMusicLossFollowsTheOutputsChannels() async {
        let mixer = await openMixer()
        XCTAssertNil(mixer.musicLossDb)
        FakeEngine.state["playerChannels"] = 16
        await mixer.refresh()
        XCTAssertEqual(mixer.musicLossDb ?? 0, 18, accuracy: 0.1)
        FakeEngine.state["monitorDevice"] = "Scarlett"
        await mixer.refresh()
        XCTAssertTrue(mixer.problems(recordingSpace: 9000).first?.text.contains("18 dB too quiet") == true)
        FakeEngine.state["playerChannels"] = 2
        await mixer.refresh()
        XCTAssertEqual(mixer.problems(recordingSpace: 9000), [], "gone with a stereo output")
    }

    func testPairsOfChannels() {
        XCTAssertEqual(MixerModel.pairs(1), [])
        XCTAssertEqual(MixerModel.pairs(5), [1, 3])
        XCTAssertEqual(MixerModel.pairs(32).last, 31)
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

    func testGoingLiveAndEnding() async throws {
        let mixer = await openMixer()
        let station = StationAddress("radio.test:8010")!
        try await mixer.goLive(station, password: "p", name: "Show")
        XCTAssertTrue(mixer.isOnAir)
        XCTAssertEqual(FakeEngine.sent.last?.body["host"] as? String, "radio.test")
        XCTAssertEqual(FakeEngine.sent.last?.body["port"] as? Int, 8010)
        await mixer.endBroadcast()
        XCTAssertFalse(mixer.isOnAir)

        FakeEngine.stationBusy = true
        do {
            try await mixer.goLive(station, password: "p", name: "Show")
            XCTFail("the station is busy")
        } catch let busy as EngineClient.StationBusy {
            XCTAssertEqual(busy.why, "someone is on air")
        }
        XCTAssertFalse(mixer.isOnAir)
        try await mixer.goLive(station, password: "p", name: "Show", force: true)
        XCTAssertTrue(mixer.isOnAir)

        FakeEngine.refuses = true
        do {
            try await mixer.goLive(station, password: "p", name: "Show", force: true)
            XCTFail("the password is wrong")
        } catch {
            XCTAssertEqual(error.localizedDescription, "wrong password")
        }
    }

    func testChecksShowABroadcastInTrouble() async {
        let item = { (state: String, listeners: Any, problems: [String]) async -> HealthItem? in
            FakeEngine.state["broadcast"] = FakeEngine.broadcast(state, listeners: listeners, problems: problems)
            let status = (await self.openMixer()).status
            return AudioHealth.health(status, recordingSpace: 9000).first { $0.id == "onair" }
        }
        let off = await item("off", NSNull(), [])
        XCTAssertNil(off)
        let live = await item("live", 3, [])
        XCTAssertEqual(live?.detail, "On air, 3 listening")
        let lost = await item("reconnecting", NSNull(), ["Off air."])
        XCTAssertEqual(lost?.ok, false)
        XCTAssertEqual(lost?.detail, "Off air.")
    }

    func testCheckingTheStationDoesNotGoOnAir() async throws {
        let mixer = await openMixer()
        let station = StationAddress("radio.test:8010")!
        try await mixer.checkStation(station, password: "secret")
        XCTAssertEqual(FakeEngine.sent.map(\.path), ["/api/broadcast/check"])
        XCTAssertEqual(FakeEngine.sent.first?.body["password"] as? String, "secret")
        XCTAssertFalse(mixer.isOnAir)
        FakeEngine.stationBusy = true
        do {
            try await mixer.checkStation(station, password: "secret")
            XCTFail("a busy station passed")
        } catch let busy as EngineClient.StationBusy {
            XCTAssertEqual(busy.why, "someone is on air")
        }
    }

    func testStationAddresses() {
        XCTAssertEqual(StationAddress(" Radio.test:8010 ")?.label, "radio.test:8010")
        XCTAssertEqual(StationAddress("http://radio.test:8010/stream?x=1")?.label, "radio.test:8010")
        XCTAssertEqual(StationAddress("radio.test")?.label, "radio.test:8000")
        for bad in ["", "  ", "http://", "two words", "radio.test:0", "radio.test:65535", "radio.test:x"] {
            XCTAssertNil(StationAddress(bad), bad)
        }
    }

    func testThePasswordIsKeptPerStation() throws {
        // Its own service name, so it never touches a real password.
        let keychain = KeychainPasswords(service: "Listening Room Test \(UUID().uuidString)")
        let (a, b) = (StationAddress("a.test:1")!, StationAddress("b.test:1")!)
        defer {
            SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: keychain.service] as CFDictionary)
        }
        XCTAssertNil(try keychain.password(for: a))
        try keychain.save("first", for: a)
        try keychain.save("sécond", for: a)
        XCTAssertEqual(try keychain.password(for: a), "sécond")
        XCTAssertNil(try keychain.password(for: b))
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

    func testTheMixCanGoToAFreeVirtualDevice() async throws {
        FakeEngine.state["send"] = ""
        FakeEngine.devices += [
            ["name": "BlackHole 2ch", "uid": "blackhole", "inputChannels": 2, "outputChannels": 2],
            ["name": "Webcam", "uid": "webcam", "inputChannels": 2, "outputChannels": 0],
        ]
        let mixer = await openMixer()
        // The Scarlett is the mic, and speakers cannot be recorded from.
        XCTAssertEqual(mixer.sendDevices.map(\.uid), ["blackhole"])
        mixer.setSend("blackhole")
        try await settle { FakeEngine.state["send"] as? String == "blackhole" }
        FakeEngine.state["sendProblem"] = "It is not connected"
        await mixer.refresh()
        XCTAssertTrue(mixer.problems(recordingSpace: 100_000).contains { $0.text.hasPrefix("It is not connected.") })
    }

    func testAnEngineWithoutClipsStillWorks() async {
        FakeEngine.state["clips"] = nil
        let mixer = await openMixer()
        XCTAssertNotNil(mixer.status)
        mixer.setClipGain("speech", 0.5)
        XCTAssertTrue(FakeEngine.sent.isEmpty)
    }
}
