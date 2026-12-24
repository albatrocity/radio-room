import AppKit
import AuthenticationServices
import CryptoKit
import Foundation

/// A random secret kept in the app, and the hash of it that travels through the browser.
struct SignInProof {
    let verifier: String

    init(verifier: String = Self.randomHex(32)) { self.verifier = verifier }

    var challenge: String {
        SHA256.hash(data: Data(verifier.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    static func randomHex(_ bytes: Int) -> String {
        var generator = SystemRandomNumberGenerator()
        return (0..<bytes).map { _ in String(format: "%02x", UInt8.random(in: .min ... .max, using: &generator)) }.joined()
    }
}

@MainActor
final class GoogleSignInSession: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let callbackScheme = "club.listeningroom.console"
    private var session: ASWebAuthenticationSession?

    func start(url: URL) async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(
                url: url,
                callbackURLScheme: Self.callbackScheme
            ) { callbackURL, error in
                if let error {
                    continuation.resume(throwing: error)
                    return
                }
                guard
                    let callbackURL,
                    let code = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false)?
                        .queryItems?
                        .first(where: { $0.name == "code" })?
                        .value,
                    !code.isEmpty
                else {
                    continuation.resume(throwing: APIError.message("Sign-in did not return to Listening Room"))
                    return
                }
                continuation.resume(returning: code)
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = true
            self.session = session
            if !session.start() {
                continuation.resume(throwing: APIError.message("Could not start Google sign-in"))
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        NSApp.keyWindow ?? NSApp.windows.first ?? ASPresentationAnchor()
    }
}
