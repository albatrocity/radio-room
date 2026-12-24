import Foundation

/// A short-lived control connection for actions the API only accepts over Socket.IO.
/// Messages are kept only while a request waits for its answer, so an open connection does not grow.
final class SocketIOClient: NSObject {
    private var task: URLSessionWebSocketTask?
    private var session: URLSession?
    private var inbox: [String] = []
    private var collecting = false
    private var joined: (room: String, user: String)?
    private let lock = NSLock()

    /// Join a room, reusing the connection when it is already there. Rejoining would drop this user from the room.
    func join(apiBase: URL, roomId: String, userId: String, username: String) async throws {
        if let joined, joined.room == roomId, joined.user == userId, task?.state == .running { return }
        try await connect(apiBase: apiBase)
        do {
            try await request(
                "LOGIN",
                payload: ["username": username, "userId": userId, "roomId": roomId],
                success: "INIT",
                failures: ["ERROR_OCCURRED", "UNAUTHORIZED"],
                timeout: 8
            )
        } catch {
            disconnect()
            throw error
        }
        joined = (roomId, userId)
    }

    /// Emit an event and wait for its answer. Any of `failures` is thrown with the server's message.
    @discardableResult
    func request(
        _ event: String,
        payload: [String: Any] = [:],
        success: String,
        failures: Set<String>,
        timeout: TimeInterval
    ) async throws -> [String: Any] {
        startCollecting()
        defer { stopCollecting() }
        let data = try JSONSerialization.data(withJSONObject: [event, payload])
        try await sendRaw("42" + String(decoding: data, as: UTF8.self))
        return try await wait(timeout: timeout, label: event) { text in
            guard let (type, data) = Self.parseEvent(text) else { return nil }
            if type == success { return data }
            if failures.contains(type) {
                throw APIError.message((data["message"] as? String) ?? "\(event) was refused")
            }
            return nil
        }
    }

    func disconnect() {
        task?.cancel(with: .goingAway, reason: nil)
        // A URLSession keeps itself and its delegate alive until it is invalidated.
        session?.invalidateAndCancel()
        task = nil
        session = nil
        joined = nil
        stopCollecting()
    }

    /// The type and data of a Socket.IO event frame, for both `["event", {type, data}]` and `[type, data]`.
    static func parseEvent(_ text: String) -> (type: String, data: [String: Any])? {
        guard text.hasPrefix("42"),
              let array = try? JSONSerialization.jsonObject(with: Data(text.dropFirst(2).utf8)) as? [Any],
              let name = array.first as? String
        else { return nil }
        let payload = array.dropFirst().first as? [String: Any] ?? [:]
        if name == "event", let type = payload["type"] as? String {
            return (type, payload["data"] as? [String: Any] ?? [:])
        }
        return (name, payload)
    }

    private func connect(apiBase: URL) async throws {
        disconnect()
        guard var components = URLComponents(url: apiBase, resolvingAgainstBaseURL: false) else {
            throw APIError.message("Bad socket URL")
        }
        components.scheme = apiBase.scheme == "https" ? "wss" : "ws"
        components.path = "/socket.io/"
        components.query = "EIO=4&transport=websocket"
        guard let url = components.url else { throw APIError.message("Bad socket URL") }

        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpShouldSetCookies = true
        let session = URLSession(configuration: config)
        let task = session.webSocketTask(with: url)
        // INIT carries the whole room, which can pass the 1 MB default.
        task.maximumMessageSize = 32 * 1024 * 1024
        self.session = session
        self.task = task
        startCollecting()
        defer { stopCollecting() }
        task.resume()
        listen(on: task)
        do {
            _ = try await wait(timeout: 8, label: "the server") { $0.hasPrefix("0") ? [:] : nil }
            try await sendRaw("40")
            _ = try await wait(timeout: 8, label: "the server") { text in
                if text.hasPrefix("44") { throw APIError.message("The server refused the connection") }
                return text.hasPrefix("40") ? [:] : nil
            }
        } catch {
            disconnect()
            throw error
        }
    }

    private func listen(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self, case .success(let message) = result else { return }
            switch message {
            case .string(let text): self.handle(text, on: task)
            case .data(let data): self.handle(String(decoding: data, as: UTF8.self), on: task)
            @unknown default: break
            }
            self.listen(on: task)
        }
    }

    private func handle(_ text: String, on task: URLSessionWebSocketTask) {
        if text == "2" {
            task.send(.string("3")) { _ in }
            return
        }
        lock.withLock {
            if collecting { inbox.append(text) }
        }
    }

    private func sendRaw(_ text: String) async throws {
        guard let task else { throw APIError.message("Socket is not connected") }
        try await task.send(.string(text))
    }

    private func wait(
        timeout: TimeInterval,
        label: String,
        match: (String) throws -> [String: Any]?
    ) async throws -> [String: Any] {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            for text in takeInbox() {
                if let found = try match(text) { return found }
            }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        throw APIError.message("Timed out waiting for \(label)")
    }

    private func takeInbox() -> [String] {
        lock.withLock {
            defer { inbox.removeAll() }
            return inbox
        }
    }

    private func startCollecting() {
        lock.withLock {
            inbox.removeAll()
            collecting = true
        }
    }

    private func stopCollecting() {
        lock.withLock {
            inbox.removeAll()
            collecting = false
        }
    }
}
