import XCTest
@testable import DJConsole

/// Stands in for the engine's soundboard.
private final class FakeBoard: URLProtocol {
    static var folder = URL(fileURLWithPath: "/")
    static var tiles: [[String: Any]] = []
    /// Method, path, and body of every command, in order.
    static var sent: [(call: String, body: [String: Any])] = []
    static var sets: [[String: Any]] = []
    static var refuses = false
    static var remote: [String: Any]?
    private static let lock = NSLock()

    static func tile(_ file: String, name: String = "Horn", color: String = "#2563eb", cell: Int = 0) -> [String: Any] {
        [
            "file": file, "name": name, "color": color, "emoji": "", "set": 1, "cell": cell, "gain": 1.0, "duckAudio": false, "mode": "once",
            "seconds": NSNull(), "playing": false, "positionSeconds": 0.0, "problem": NSNull(),
        ]
    }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "board.test" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        Self.lock.lock()
        defer { Self.lock.unlock() }
        let parts = request.url!.path.split(separator: "/").map(String.init)
        let method = request.httpMethod ?? "GET"
        var code = 200
        if method != "GET" {
            let body = (try? JSONSerialization.jsonObject(with: Self.read(request))) as? [String: Any] ?? [:]
            Self.sent.append((method + " " + parts.dropFirst(2).joined(separator: "/"), body))
            code = Self.refuses ? 409 : 200
            if !Self.refuses { Self.apply(method, parts, body) }
        }
        var answer: [String: Any] = code == 200
            ? ["folder": Self.folder.path, "sets": Self.sets, "tiles": Self.tiles] : ["error": "The board is full"]
        answer["remote"] = Self.remote
        client?.urlProtocol(
            self, didReceive: HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: nil)!,
            cacheStoragePolicy: .notAllowed
        )
        client?.urlProtocol(self, didLoad: try! JSONSerialization.data(withJSONObject: answer))
        client?.urlProtocolDidFinishLoading(self)
    }

    private static func apply(_ method: String, _ parts: [String], _ body: [String: Any]) {
        if parts.dropFirst(2).first == "sets" {
            let index = parts.count > 3 ? sets.firstIndex { $0["id"] as? Int == Int(parts[3]) } : nil
            switch (method, index) {
            case ("POST", _): sets.append(["id": 2, "name": body["name"]!])
            case ("DELETE", let index?): sets.remove(at: index)
            case (_, let index?):
                sets[index].merge(body.filter { $0.key == "name" }) { $1 }
                if let to = body["index"] as? Int { sets.insert(sets.remove(at: index), at: to) }
            default: break
            }
            return
        }
        if method == "POST", parts.count == 3 {
            let after = (tiles.compactMap { $0["cell"] as? Int }.max() ?? -1) + 1
            tiles.append(tile(
                body["file"] as! String, name: body["name"] as! String, color: body["color"] as! String,
                cell: body["cell"] as? Int ?? after
            ))
            tiles[tiles.count - 1]["set"] = body["set"]
        }
        if parts.last == "remote" { remote?.merge(body) { $1 } }
        if parts.last == "cells" {
            for (file, cell) in body { tiles[tiles.firstIndex { $0["file"] as? String == file }!]["cell"] = cell }
            tiles.sort { ($0["cell"] as! Int) < ($1["cell"] as! Int) }
        }
        guard parts.count > 3, let index = tiles.firstIndex(where: { $0["file"] as? String == parts[3] }) else { return }
        switch method {
        case "PUT": tiles[index].merge(body) { $1 }
        case "DELETE": tiles.remove(at: index)
        default: tiles[index]["playing"] = parts.last == "press"
        }
    }

    private static func read(_ request: URLRequest) -> Data {
        guard let stream = request.httpBodyStream else { return request.httpBody ?? Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { data.append(buffer, count: count) }
        return data
    }
}

@MainActor
final class BoardTests: XCTestCase {
    private var folder = URL(fileURLWithPath: "/")

    override func setUp() async throws {
        URLProtocol.registerClass(FakeBoard.self)
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("board-" + UUID().uuidString)
        let tiles = folder.appendingPathComponent("tiles")
        try FileManager.default.createDirectory(at: tiles, withIntermediateDirectories: true)
        FakeBoard.folder = tiles
        FakeBoard.tiles = ["a", "b", "c"].enumerated().map { FakeBoard.tile($1 + ".wav", name: $1, cell: $0) }
        FakeBoard.sets = [["id": 1, "name": "Set 1"]]
        FakeBoard.sent = []
        FakeBoard.refuses = false
        FakeBoard.remote = nil
    }

    override func tearDown() async throws {
        URLProtocol.unregisterClass(FakeBoard.self)
        try FileManager.default.removeItem(at: folder)
    }

    private func open() async -> BoardModel {
        let board = BoardModel(client: EngineClient(baseURL: "http://board.test", tokenURL: folder.appendingPathComponent("token")))
        await board.refresh()
        return board
    }

    private func settle(_ done: () -> Bool) async throws {
        for _ in 0..<200 where !done() { try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertTrue(done())
    }

    func testLettingGoNeverOvertakesPressing() async throws {
        let board = await open()
        for _ in 0..<20 {
            board.press(board.tiles[0])
            board.release(board.tiles[0])
        }
        try await settle { FakeBoard.sent.count == 40 }
        let wanted = (0..<20).flatMap { _ in ["POST tiles/a.wav/press", "POST tiles/a.wav/stop"] }
        XCTAssertEqual(FakeBoard.sent.map(\.call), wanted)
    }

    func testASliderIsShownAtOnceAndSentWithoutFlooding() async throws {
        let board = await open()
        for step in 1...50 { board.setGain(["b.wav"], Double(step) / 50) }
        board.setMode(["b.wav"], .loop)
        XCTAssertEqual(board.tiles[1].gain, 1)
        XCTAssertEqual(board.tiles[1].mode, .loop)
        try await settle { FakeBoard.tiles[1]["mode"] as? String == "loop" }
        XCTAssertLessThan(FakeBoard.sent.count, 5)
        try await settle { board.tiles[1].mode == .loop }
    }

    func testTilesMoveTogetherAndKeepGaps() async throws {
        let board = await open()
        board.arrange(["a.wav": 8, "b.wav": 0, "c.wav": 2])
        XCTAssertEqual(board.tiles.map(\.name), ["b", "c", "a"], "shown at once")
        XCTAssertEqual(board.tiles.map(\.cell), [0, 2, 8])
        board.arrange(["a.wav": 8, "c.wav": 2])
        try await settle { !FakeBoard.sent.isEmpty }
        await board.refresh()
        XCTAssertEqual(board.tiles.map(\.cell), [0, 2, 8])
        XCTAssertEqual(FakeBoard.sent.map(\.call), ["PUT cells"], "nothing moved the second time")
        XCTAssertEqual(FakeBoard.sent[0].body as? [String: Int], ["a.wav": 8, "b.wav": 0], "only what moved")
    }

    func testSeveralTilesChangeAndGoTogether() async throws {
        let board = await open()
        board.setColor(["a.wav", "c.wav"], "#b91c1c")
        board.setDucks(["a.wav", "c.wav"], true)
        XCTAssertEqual(board.tiles.map(\.duckAudio), [true, false, true])
        try await settle { FakeBoard.sent.count == 2 }
        XCTAssertEqual(FakeBoard.tiles.map { $0["color"] as? String }, ["#b91c1c", "#2563eb", "#b91c1c"])
        board.remove(["a.wav", "b.wav"])
        try await settle { board.tiles.map(\.name) == ["c"] }
        XCTAssertEqual(board.tiles[0].cell, 2, "the rest stay where they are")
    }

    /// Farrago's rules, as Ross showed them.
    func testTilesMakeRoomForTheOneBeingDragged() {
        let row = ["a": 0, "b": 1, "c": 2, "d": 3]
        let move = { (file: String, to: Int, from: Int) in BoardLayout.move(file, to: to, from: from, in: row) }
        XCTAssertEqual(move("a", 9, 0), ["a": 9, "b": 1, "c": 2, "d": 3], "an empty square leaves a gap")
        XCTAssertEqual(move("a", 1, 0), ["a": 1, "b": 0, "c": 2, "d": 3], "neighbors trade places")
        XCTAssertEqual(move("a", 3, 2), ["b": 0, "c": 1, "d": 2, "a": 3])
        XCTAssertEqual(move("d", 0, 1), ["d": 0, "a": 1, "b": 2, "c": 3])
        XCTAssertEqual(move("d", 1, 7), ["a": 0, "d": 1, "b": 2, "c": 3], "from below, on to the next gap")
        XCTAssertEqual(move("a", 0, 1), row, "back home")
        // From the recording: past a tile with gaps on both sides.
        let gaps = ["car": 7, "drum": 2]
        XCTAssertEqual(BoardLayout.move("drum", to: 7, from: 1, in: gaps), ["drum": 7, "car": 8])
        XCTAssertEqual(BoardLayout.move("drum", to: 6, from: 7, in: gaps), ["drum": 6, "car": 7])
        XCTAssertEqual(BoardLayout.move("drum", to: 7, from: 6, in: gaps), ["drum": 7, "car": 6])
        // No room to the left, though the drag came from there.
        XCTAssertEqual(BoardLayout.move("x", to: 1, from: 0, in: ["a": 0, "b": 1, "x": 9]), ["a": 0, "x": 1, "b": 2])
    }

    func testRemoteTurnsOnAndSaysWhereItIs() async throws {
        let board = await open()
        XCTAssertNil(board.board?.remote, "an older engine has none")
        FakeBoard.remote = ["on": false, "port": 9877, "devices": 0]
        await board.refresh()
        board.setRemote(true)
        XCTAssertEqual(board.board?.remote?.on, true, "shown at once")
        try await settle { FakeBoard.remote?["on"] as? Bool == true }

        let here = RemoteAddresses(numbers: ["192.168.1.20", "10.0.0.4"], name: "dj-mac.local")
        XCTAssertEqual(here.links(port: 9877), ["http://192.168.1.20:9877/soundboard", "http://dj-mac.local:9877/soundboard"])
        XCTAssertEqual(RemoteAddresses().links(port: 9877), [])
        XCTAssertNotNil(BoardRemoteView.qrCode(here.links(port: 9877)[0]))
    }

    func testSetsAreAddedRenamedMovedAndDeletedWithTheirSounds() async throws {
        let board = await open()
        var opened: Int?
        board.addSet("Late show") { opened = $0 }
        try await settle { board.sets.count == 2 }
        XCTAssertEqual(opened, 2)
        board.move(["a.wav", "b.wav"], toSet: 2)
        XCTAssertEqual(board.tiles.filter { $0.set == 2 }.map(\.name), ["a", "b"], "shown at once")
        board.renameSet(2, " Early show ")
        board.renameSet(2, " ")
        board.moveSet(2, to: 0)
        board.moveSet(2, to: -1)
        XCTAssertEqual(board.sets.map(\.name), ["Early show", "Set 1"])
        try await settle { FakeBoard.sets.first?["name"] as? String == "Early show" }

        board.removeSet(2)
        try await settle { board.sets.map(\.id) == [1] }
        XCTAssertEqual(board.tiles.map(\.name), ["c"])
        XCTAssertEqual(FakeBoard.sent.suffix(3).map(\.call), ["DELETE tiles/a.wav", "DELETE tiles/b.wav", "DELETE sets/2"])
    }

    func testUpToTwoEmojiAreTakenFromWhatIsTyped() {
        let cases: [(String, String?)] = [
            ("🥁", "🥁"), ("🥁🎺", "🥁🎺"), ("🥁🎺🎸", "🎺🎸"), ("🥁 🎺x", "🥁🎺"), ("🥁🥁", "🥁🥁"), ("👨‍👩‍👧‍👦👍🏽🇨🇦", "👍🏽🇨🇦"), ("🎺x", "🎺"), ("👨‍👩‍👧‍👦", "👨‍👩‍👧‍👦"), ("👍🏽", "👍🏽"), ("🇨🇦", "🇨🇦"), ("❤️", "❤️"), ("1️⃣", "1️⃣"),
            ("1", nil), ("#", nil), ("horn", nil), ("é", nil), ("", nil),
        ]
        for (text, emoji) in cases { XCTAssertEqual(BoardModel.emoji(in: text), emoji, text) }
    }

    func testPointsAndSquares() {
        for width in [300.0, 660, 1500] {
            let grid = BoardGeometry(width: width)
            for cell in [0, 5, 6, 17] {
                let frame = grid.frame(cell)
                XCTAssertEqual(grid.nearest(CGPoint(x: frame.midX, y: frame.midY)), cell)
                XCTAssertEqual(grid.nearest(CGPoint(x: frame.minX, y: frame.maxY)), cell)
            }
            XCTAssertEqual(grid.nearest(CGPoint(x: -50, y: -50)), 0)
            XCTAssertEqual(grid.nearest(CGPoint(x: 9999, y: 0)), 5)
            XCTAssertGreaterThanOrEqual(grid.tile.width, BoardGeometry.minimumWidth)
        }
        // The narrowest pane is 350 points, with 28 of padding.
        for width in stride(from: 322.0, through: 1500, by: 7) {
            XCTAssertLessThanOrEqual(BoardGeometry(width: width).size(rows: 1).width, width, "all six columns fit")
        }
        XCTAssertTrue(BoardGeometry(width: 322).isCompact)
        XCTAssertFalse(BoardGeometry(width: 800).isCompact)
    }

    func testFilesAreCopiedAndTheOriginalIsLeftAlone() async throws {
        let board = await open()
        let original = folder.appendingPathComponent("Air horn 100% (épic).WAV")
        try Data("sound".utf8).write(to: original)
        let note = folder.appendingPathComponent("notes.txt")
        try Data("x".utf8).write(to: note)
        await board.add([note, original], to: 1, at: 10)
        XCTAssertEqual(board.tiles.last?.cell, 10)
        XCTAssertEqual(board.tiles.last?.name, "Air horn 100% (épic)")
        XCTAssertEqual(board.error, "notes.txt is not an audio file.")
        let copy = FakeBoard.folder.appendingPathComponent(board.tiles.last!.file)
        XCTAssertEqual(try Data(contentsOf: copy), Data("sound".utf8))
        XCTAssertNotNil(board.tiles.last!.file.range(of: #"^[A-F0-9-]{36}\.wav$"#, options: .regularExpression))
        XCTAssertTrue(FileManager.default.fileExists(atPath: original.path))
    }

    func testARefusedFileLeavesNoCopyBehind() async throws {
        let board = await open()
        let original = folder.appendingPathComponent("horn.mp3")
        try Data("sound".utf8).write(to: original)
        FakeBoard.refuses = true
        await board.add([original], to: 1)
        XCTAssertEqual(board.error, "horn.mp3 was not added. The board is full")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: FakeBoard.folder.path), [])
        XCTAssertEqual(board.tiles.count, 3)
    }

    func testARefusedPressSaysWhy() async throws {
        let board = await open()
        FakeBoard.refuses = true
        board.press(board.tiles[0])
        try await settle { board.error == "The board is full" }
        FakeBoard.refuses = false
        board.press(board.tiles[0])
        try await settle { board.isPlaying && board.error.isEmpty }
    }

    func testAudioFilesAreRecognized() {
        for name in ["a.mp3", "a.WAV", "a.aiff", "a.m4a", "a.flac", "a.ogg", "a.opus"] {
            XCTAssertTrue(BoardModel.isAudio(URL(fileURLWithPath: "/" + name)), name)
        }
        for name in ["a.txt", "a", "a.jpg"] { XCTAssertFalse(BoardModel.isAudio(URL(fileURLWithPath: "/" + name)), name) }
    }
}
