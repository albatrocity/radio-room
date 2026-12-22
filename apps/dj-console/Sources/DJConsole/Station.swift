import Foundation
import Security

/// Where the stream is sent. People paste what they have, so a listener link works too.
struct StationAddress: Equatable {
    var host: String
    var port: Int

    init?(_ text: String) {
        let text = text.trimmed
        guard !text.isEmpty,
              let parts = URLComponents(string: text.contains("://") ? text : "http://" + text),
              let host = parts.host, !host.isEmpty, !host.contains(" ")
        else { return nil }
        let port = parts.port ?? 8000
        // The engine sends audio to the port after this one.
        guard (1..<65535).contains(port) else { return nil }
        self.host = host.lowercased()
        self.port = port
    }

    var label: String { "\(host):\(port)" }
}

protocol PasswordStore {
    /// Nil when none is saved.
    func password(for station: StationAddress) throws -> String?
    func save(_ password: String, for station: StationAddress) throws
}

/// The station password is only in the login Keychain. It goes to the engine at Go Live, which does not
/// write it down either.
struct KeychainPasswords: PasswordStore {
    var service = "Listening Room Station"

    private func query(_ station: StationAddress) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: station.label]
    }

    func password(for station: StationAddress) throws -> String? {
        var query = query(station)
        query[kSecReturnData] = true
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        try check(status)
        return (found as? Data).flatMap { String(data: $0, encoding: .utf8) }
    }

    func save(_ password: String, for station: StationAddress) throws {
        let data = [kSecValueData: Data(password.utf8)] as [CFString: Any]
        let status = SecItemUpdate(query(station) as CFDictionary, data as CFDictionary)
        guard status == errSecItemNotFound else { return try check(status) }
        let item = query(station).merging(data) { $1 }
            .merging([kSecAttrLabel: "Listening Room Station (\(station.label))"]) { $1 }
        try check(SecItemAdd(item as CFDictionary, nil))
    }

    private func check(_ status: OSStatus) throws {
        guard status != errSecSuccess else { return }
        let why = SecCopyErrorMessageString(status, nil) as String? ?? "error \(status)"
        throw APIError.message("The Keychain did not answer: \(why)")
    }
}
