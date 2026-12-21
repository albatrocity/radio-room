import CryptoKit
import Foundation

/// The local music server: first-run account and scan progress.
struct NavidromeClient {
    let baseURL: String

    struct Account: Equatable {
        var username: String
        var password: String
    }

    struct Scan: Equatable {
        var scanning: Bool
        var count: Int
    }

    enum AccountError: LocalizedError {
        case alreadyHasAccount
        case wrongPassword

        var errorDescription: String? {
            switch self {
            case .alreadyHasAccount: return "Navidrome already has an account. Enter it in Settings → Library."
            case .wrongPassword: return "Navidrome refused the account in Settings → Library."
            }
        }
    }

    /// Navidrome accepts this only while it has no users, so it cannot replace an existing account.
    func createFirstAccount() async throws -> Account {
        let account = Account(username: "listening-room", password: SignInProof.randomHex(16))
        do {
            _ = try await LocalClient.sendJSON(
                try url("/auth/createAdmin"),
                method: "POST",
                body: ["username": account.username, "password": account.password]
            )
        } catch APIError.status(403, _) {
            throw AccountError.alreadyHasAccount
        }
        return account
    }

    func scan(account: Account) async throws -> Scan {
        let salt = SignInProof.randomHex(8)
        let token = Insecure.MD5.hash(data: Data((account.password + salt).utf8))
            .map { String(format: "%02x", $0) }.joined()
        var components = URLComponents(url: try url("/rest/getScanStatus.view"), resolvingAgainstBaseURL: false)
        components?.queryItems = [
            .init(name: "u", value: account.username),
            .init(name: "t", value: token),
            .init(name: "s", value: salt),
            .init(name: "v", value: "1.16.1"),
            .init(name: "c", value: "listening-room-console"),
            .init(name: "f", value: "json"),
        ]
        guard let url = components?.url else { throw APIError.message("Bad Navidrome URL") }
        return try Self.parseScan(await LocalClient.getJSON(url))
    }

    static func parseScan(_ json: [String: Any]) throws -> Scan {
        let response = json["subsonic-response"] as? [String: Any] ?? [:]
        if response["status"] as? String != "ok" {
            let error = response["error"] as? [String: Any] ?? [:]
            if jsonInt(error["code"]) == 40 { throw AccountError.wrongPassword }
            throw APIError.message(error["message"] as? String ?? "Navidrome did not answer")
        }
        let status = response["scanStatus"] as? [String: Any] ?? [:]
        return Scan(scanning: status["scanning"] as? Bool ?? false, count: jsonInt(status["count"]) ?? 0)
    }

    private func url(_ path: String) throws -> URL {
        var base = baseURL.trimmed
        while base.hasSuffix("/") { base.removeLast() }
        guard let url = URL(string: base + path) else { throw APIError.message("Bad Navidrome URL") }
        return url
    }
}
