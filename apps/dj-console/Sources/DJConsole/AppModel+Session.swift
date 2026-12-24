import AuthenticationServices
import Foundation

/// Who is signed in, to which server, and which music accounts are linked.
extension AppModel {
    func setServer(_ server: ServerPreset) async {
        guard let urls = server.urls else { return }
        config.apiBaseURL = urls.api
        config.webBaseURL = urls.web
        await serverChanged()
    }

    /// A session belongs to one API, so check it again after the server changes.
    func serverChanged() async {
        saveConfig()
        rooms = []
        shows = []
        await restoreSession()
    }

    func restoreSession() async {
        do {
            let user = try await api.currentUser()
            self.user = user
            config.platformUserId = user.id
            config.platformUserName = user.name
            saveConfig()
            await refreshLists()
            await refreshServiceLinks()
        } catch {
            user = nil
            spotifyLinked = false
            tidalLinked = false
        }
    }

    func signIn() async {
        busy = true
        errorMessage = ""
        defer { busy = false }
        do {
            let user = try await api.signIn(email: email, password: password)
            try await acceptSignedInUser(user)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func startGoogleSignIn() async {
        busy = true
        errorMessage = ""
        defer { busy = false }
        do {
            saveConfig()
            // Only this run of the app knows the verifier, so a code that leaks from the browser is useless.
            let proof = SignInProof()
            let start = config.webBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                + "/console-auth?challenge=" + proof.challenge
            guard let url = URL(string: start) else {
                throw APIError.message("Bad web URL")
            }
            let code = try await googleSignIn.start(url: url)
            let user = try await api.redeemConsoleHandoff(code: code, verifier: proof.verifier)
            try await acceptSignedInUser(user)
        } catch {
            let nsError = error as NSError
            if nsError.domain == ASWebAuthenticationSessionErrorDomain,
               nsError.code == ASWebAuthenticationSessionError.canceledLogin.rawValue
            {
                return
            }
            errorMessage = error.localizedDescription
        }
    }

    func acceptSignedInUser(_ user: PlatformUser) async throws {
        guard user.role == "admin" else {
            throw APIError.message("This account is not a platform admin")
        }
        self.user = user
        config.platformUserId = user.id
        config.platformUserName = user.name
        saveConfig()
        password = ""
        await refreshLists()
        await refreshServiceLinks()
    }

    func refreshServiceLinks() async {
        guard user != nil else {
            spotifyLinked = false
            tidalLinked = false
            return
        }
        do {
            let links = try await api.serviceLinks()
            spotifyLinked = links.spotify
            tidalLinked = links.tidal
        } catch {
            // Keep the last known link state if the status call fails.
        }
    }

    func openSpotifyConnect() {
        guard let user else { return }
        beginServiceOAuth(
            service: "spotify",
            url: URL(string: "\(config.apiBaseURL)/auth/spotify/login?userId=\(user.id)&redirect=/")
        )
    }

    func openTidalConnect() {
        guard let user else { return }
        beginServiceOAuth(
            service: "tidal",
            url: URL(string: "\(config.apiBaseURL)/auth/tidal/login?userId=\(user.id)&redirect=/")
        )
    }

    func handleOAuthNavigation(_ url: URL) {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let toast = items.first(where: { $0.name == "toast" })?.value ?? ""
        let error = items.first(where: { $0.name == "error" })?.value ?? ""
        if toast.localizedCaseInsensitiveContains("authentication successful") {
            finishServiceOAuth()
            return
        }
        if !error.isEmpty {
            oauthURL = nil
            oauthWatchTask?.cancel()
            errorMessage = items.first(where: { $0.name == "message" })?.value ?? error
        }
    }

    func dismissServiceOAuth() {
        oauthURL = nil
        oauthWatchTask?.cancel()
        Task { await refreshServiceLinks() }
    }

    func beginServiceOAuth(service: String, url: URL?) {
        oauthService = service
        oauthStartedLinked = service == "spotify" ? spotifyLinked : tidalLinked
        oauthURL = url
        oauthWatchTask?.cancel()
        oauthWatchTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 800_000_000)
                guard let self, self.oauthURL != nil else { return }
                await self.refreshServiceLinks()
                let linkedNow = service == "spotify" ? self.spotifyLinked : self.tidalLinked
                if linkedNow && !self.oauthStartedLinked {
                    self.finishServiceOAuth()
                    return
                }
            }
        }
    }

    func finishServiceOAuth() {
        oauthURL = nil
        oauthWatchTask?.cancel()
        statusMessage = oauthService == "tidal" ? "TIDAL linked" : "Spotify linked"
        Task { await refreshServiceLinks() }
    }

    func cookiesForWebView() -> [HTTPCookie] {
        api.cookiesForWebView()
    }
}
