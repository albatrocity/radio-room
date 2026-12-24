import Foundation

enum APIError: LocalizedError {
    case message(String)
    case status(Int, String)

    var errorDescription: String? {
        switch self {
        case .message(let text): return text
        case .status(let code, let text): return "HTTP \(code): \(text)"
        }
    }
}

final class APIClient {
    let session: URLSession
    var apiBaseURL: URL
    var webBaseURL: URL

    init(apiBaseURL: URL, webBaseURL: URL) {
        self.apiBaseURL = apiBaseURL
        self.webBaseURL = webBaseURL
        let config = URLSessionConfiguration.default
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.timeoutIntervalForRequest = 20
        self.session = URLSession(configuration: config)
    }

    func signIn(email: String, password: String) async throws -> PlatformUser {
        let body = ["email": email, "password": password]
        _ = try await json(
            path: "/api/auth/sign-in/email",
            method: "POST",
            body: body,
            origin: webBaseURL
        )
        return try await currentUser()
    }

    func redeemConsoleHandoff(code: String, verifier: String) async throws -> PlatformUser {
        _ = try await json(
            path: "/api/console-auth/redeem",
            method: "POST",
            body: ["code": code, "verifier": verifier],
            origin: webBaseURL
        )
        return try await currentUser()
    }

    func serviceLinks() async throws -> (spotify: Bool, tidal: Bool) {
        let obj = try await json(path: "/api/console-auth/services", method: "GET", origin: webBaseURL)
        return (
            spotify: (obj["spotify"] as? Bool) ?? false,
            tidal: (obj["tidal"] as? Bool) ?? false
        )
    }

    func currentUser() async throws -> PlatformUser {
        let obj = try await json(path: "/api/auth/get-session", method: "GET", origin: webBaseURL)
        guard let user = obj["user"] as? [String: Any],
              let id = user["id"] as? String
        else {
            throw APIError.message("Not signed in")
        }
        return PlatformUser(
            id: id,
            name: (user["name"] as? String) ?? (user["email"] as? String) ?? "Admin",
            email: (user["email"] as? String) ?? "",
            role: (user["role"] as? String) ?? ""
        )
    }

    func createRadioBridgeRoom(
        title: String,
        showId: String?,
        sources: [String],
        isPublic: Bool
    ) async throws -> CreatedRoom {
        var body: [String: Any] = [
            "title": title,
            "type": "radio",
            "radioListenUrl": "https://stream1.rcast.net/66341",
            "radioMetaUrl": "http://live.rcast.net:8678",
            "radioProtocol": "shoutcastv2",
            "playbackControllerId": "bridge",
            "playbackMode": "app-controlled",
            "deputizeOnJoin": false,
            "public": isPublic,
            "metadataSourceIds": sources,
        ]
        if let showId, !showId.isEmpty {
            body["showId"] = showId
        }
        let obj = try await json(path: "/rooms", method: "POST", body: body, origin: webBaseURL)
        guard let room = obj["room"] as? [String: Any],
              let parsed = parseRoom(room, fallbackTitle: title)
        else {
            throw APIError.message("Room create returned no id")
        }
        return parsed
    }

    func listRooms() async throws -> [CreatedRoom] {
        let obj = try await json(path: "/rooms/", method: "GET", origin: webBaseURL)
        let rooms = obj["rooms"] as? [[String: Any]] ?? []
        return rooms.compactMap { parseRoom($0, fallbackTitle: "") }
    }

    func getRoom(id: String) async throws -> CreatedRoom {
        let obj = try await json(path: "/rooms/\(id)", method: "GET", origin: webBaseURL)
        guard let room = obj["room"] as? [String: Any],
              let parsed = parseRoom(room, fallbackTitle: id)
        else {
            throw APIError.message("Room not found")
        }
        return parsed
    }

    func deleteRoom(id: String) async throws {
        _ = try await json(path: "/rooms/\(id)", method: "DELETE", origin: webBaseURL)
    }

    /// Nil when the room does not control its own playback, or the server is too old to say.
    func playback(roomId: String) async throws -> RoomPlayback? {
        do {
            return RoomPlayback(try await json(path: "/rooms/\(roomId)/playback", method: "GET", origin: webBaseURL))
        } catch APIError.status(404, _) {
            return nil
        }
    }

    /// Send `action` ("play", "pause", or "skip") or `autoAdvance`.
    func controlPlayback(roomId: String, _ change: [String: Any]) async throws -> RoomPlayback? {
        RoomPlayback(try await json(path: "/rooms/\(roomId)/playback", method: "POST", body: change, origin: webBaseURL))
    }

    private func parseRoom(_ room: [String: Any], fallbackTitle: String) -> CreatedRoom? {
        guard let id = room["id"] as? String else { return nil }
        return CreatedRoom(
            id: id,
            title: (room["title"] as? String) ?? fallbackTitle,
            creator: (room["creator"] as? String) ?? "",
            isPublic: (room["public"] as? Bool) ?? true
        )
    }

    func readyShows() async throws -> [ReadyShow] {
        let obj = try await json(path: "/api/public/scheduling/ready-shows", method: "GET", origin: webBaseURL)
        let shows = obj["shows"] as? [[String: Any]] ?? []
        return shows.compactMap { show in
            guard let id = show["id"] as? String else { return nil }
            return ReadyShow(id: id, title: (show["title"] as? String) ?? id)
        }
    }

    func cookiesForWebView() -> [HTTPCookie] {
        HTTPCookieStorage.shared.cookies ?? []
    }

    private func json(
        path: String,
        method: String,
        body: [String: Any]? = nil,
        origin: URL
    ) async throws -> [String: Any] {
        guard let url = URL(string: path, relativeTo: apiBaseURL)?.absoluteURL else {
            throw APIError.message("Bad URL \(path)")
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(origin.absoluteString, forHTTPHeaderField: "Origin")
        if let body {
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let text = String(data: data, encoding: .utf8) ?? ""
        guard (200..<300).contains(status) else {
            throw APIError.status(status, text.isEmpty ? "request failed" : text)
        }
        if data.isEmpty { return [:] }
        let parsed = try JSONSerialization.jsonObject(with: data)
        if parsed is NSNull { return [:] }
        return parsed as? [String: Any] ?? [:]
    }
}
