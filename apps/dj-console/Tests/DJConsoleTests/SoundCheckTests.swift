import XCTest
@testable import DJConsole

@MainActor
final class SoundCheckTests: XCTestCase {
    private let check = SoundCheck()
    private let start = Date(timeIntervalSince1970: 0)

    private func status(_ changes: [String: Any] = [:], mics: [[String: Any]] = [[:]]) throws -> EngineStatus {
        var state: [String: Any] = [
            "running": true, "monitorDevice": "Scarlett", "micDevice": "Scarlett", "micPermission": "allowed",
            "micChannels": 4, "tappedProcesses": 1, "programmeSilent": false, "monitor": "", "mic": "",
            "programmeGain": 1.0, "recording": ["active": false, "seconds": 0.0] as [String: Any],
            "strips": mics.enumerated().map { i, mic in
                ["input": i + 1, "gain": 1.0, "mute": false, "duckAudio": true, "inMonitor": true, "present": true].merging(mic) { $1 }
            },
        ]
        state.merge(changes) { $1 }
        return try JSONDecoder().decode(EngineStatus.self, from: JSONSerialization.data(withJSONObject: state))
    }

    private func levels(music: Double = -120, air: Double = -120, mics: [Double] = [-120]) -> EngineLevels {
        EngineLevels(programmeDb: music, airDb: air, strips: mics)
    }

    private func item(_ id: SoundCheckItem.Kind, _ status: EngineStatus, playing: String? = nil, station: String = "") -> SoundCheckItem? {
        check.items(status, enabled: ["spotify", "local"], playing: playing, station: station).first { $0.id == id }
    }

    func testMusicCountsForTheSourceThatKeepsPlaying() throws {
        let status = try status()
        func play(_ source: String?, from: Double, to: Double) {
            for tenth in Int(from * 10)...Int(to * 10) {
                check.hear(levels(music: -20), status: status, source: source, at: start.addingTimeInterval(Double(tenth) / 10))
            }
        }
        play("spotify", from: 0, to: 2)
        // Bridge names a new source late, so a short stretch proves nothing.
        play("local", from: 2.1, to: 4)
        XCTAssertEqual(check.sources, [])
        play("local", from: 4, to: 6)
        XCTAssertEqual(check.sources, ["local"])
        XCTAssertEqual(item(.music("local"), status)?.state, .done)
        XCTAssertEqual(item(.music("spotify"), status)?.state, .todo)
        play(nil, from: 7, to: 20)
        XCTAssertEqual(check.sources, ["local"])
    }

    func testSilentAndMutedMusicIsNotHeard() throws {
        for second in 0..<10 {
            check.hear(levels(music: -70), status: try status(), source: "spotify", at: start.addingTimeInterval(Double(second)))
        }
        XCTAssertEqual(check.sources, [])
        XCTAssertEqual(item(.music("spotify"), try status(["programmeSilent": true]), playing: "spotify")?.state, .problem)
        XCTAssertEqual(item(.music("spotify"), try status(["programmeMute": true]))?.detail, "Music is muted in the mixer")
    }

    func testEachMicHasToBeHeard() throws {
        let status = try status(mics: [[:], [:], ["mute": true], ["present": false], ["input": 0]])
        check.hear(levels(mics: [-10, -80, -120, -120, -120]), status: status, source: nil)
        XCTAssertEqual(item(.mic(0), status)?.state, .todo, "a single bump is not a voice")
        for _ in 0..<SoundCheck.voiceReadings { check.hear(levels(mics: [-30, -80, -120, -120, -120]), status: status, source: nil) }
        XCTAssertEqual((0..<4).map { item(.mic($0), status)?.state }, [.done, .todo, .problem, .problem])
        XCTAssertNil(item(.mic(4), status))
        // Another interface has not been heard yet.
        check.hear(levels(), status: try self.status(["micDevice": "Other"]), source: nil)
        XCTAssertEqual(check.inputs, [])
        XCTAssertEqual(item(.noMic, try self.status(mics: []))?.state, .todo)
    }

    func testOnlyAHardwareMixerAnswersForItself() throws {
        check.headphones = .playing
        check.hear(levels(air: -20), status: try status(), source: nil)
        XCTAssertEqual(check.headphones, .playing)
        check.reset()
        check.headphones = .playing
        check.hear(levels(air: -20), status: try status(["desk": true]), source: nil)
        XCTAssertEqual(check.headphones, .heard)
        // Other headphones need their own test.
        check.hear(levels(), status: try status(["desk": true, "monitorDevice": "Other"]), source: nil)
        XCTAssertEqual(check.headphones, .untried)
        XCTAssertEqual(item(.headphones, try status(["monitorDevice": NSNull()]))?.state, .problem)
    }

    func testReadyWithoutAStationButNotWithARefusedOne() throws {
        let status = try status()
        check.headphones = .heard
        for _ in 0..<SoundCheck.voiceReadings { check.hear(levels(mics: [-20]), status: status, source: nil) }
        func ready(_ station: String) -> Bool {
            SoundCheck.isReady(check.items(status, enabled: [], playing: nil, station: station), station: station)
        }
        XCTAssertTrue(ready(""))
        XCTAssertFalse(ready("radio.test:8000"))
        check.login = .refused("Wrong password")
        XCTAssertFalse(ready("radio.test:8000"))
        check.login = .accepted
        XCTAssertTrue(ready("radio.test:8000"))
    }

    func testTheTestSoundIsAWavFile() throws {
        let wav = TestSound.wav
        XCTAssertEqual(wav.count, 44 + TestSound.rate * 2)
        XCTAssertEqual(String(data: wav.prefix(4), encoding: .ascii), "RIFF")
        XCTAssertGreaterThan(wav.dropFirst(44).max() ?? 0, 0)
    }
}
