import SwiftUI
import WebKit

struct RoomWebView: NSViewRepresentable {
    let url: URL
    let cookies: [HTTPCookie]
    let userId: String
    let username: String

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        if context.coordinator.needsLoad(url, userId: userId) { injectSession(into: view) }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    private func injectSession(into view: WKWebView) {
        let store = view.configuration.websiteDataStore.httpCookieStore
        let group = DispatchGroup()
        for cookie in cookies {
            group.enter()
            store.setCookie(cookie) { group.leave() }
        }
        group.notify(queue: .main) {
            let script = """
            localStorage.setItem('radio-session-id', '\(escape(userId))');
            localStorage.setItem('radio-session-username', '\(escape(username))');
            localStorage.setItem('radio-session-admin', 'true');
            """
            view.configuration.userContentController.removeAllUserScripts()
            view.configuration.userContentController.addUserScript(
                WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
            view.load(URLRequest(url: url))
        }
    }

    private func escape(_ value: String) -> String {
        value.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        private var asked: (url: URL, userId: String)?

        /// True for another room or another person. The page may change its own address, so what it shows
        /// now says nothing. Comparing with that reloaded the room when the co-host changed pages.
        func needsLoad(_ url: URL, userId: String) -> Bool {
            if let asked, asked == (url, userId) { return false }
            asked = (url, userId)
            return true
        }

        func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            // A room that never opened is tried again on the next update. One that is open is left alone.
            if view.url == nil, (error as NSError).code != NSURLErrorCancelled { asked = nil }
        }
    }
}

struct OAuthWebView: NSViewRepresentable {
    let url: URL
    let cookies: [HTTPCookie]
    var onNavigate: (URL) -> Void

    func makeNSView(context: Context) -> WKWebView {
        let view = WKWebView()
        view.navigationDelegate = context.coordinator
        context.coordinator.onNavigate = onNavigate
        let store = view.configuration.websiteDataStore.httpCookieStore
        let group = DispatchGroup()
        for cookie in cookies {
            group.enter()
            store.setCookie(cookie) { group.leave() }
        }
        group.notify(queue: .main) {
            view.load(URLRequest(url: url))
        }
        return view
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {
        context.coordinator.onNavigate = onNavigate
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(onNavigate: onNavigate)
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var onNavigate: (URL) -> Void

        init(onNavigate: @escaping (URL) -> Void) {
            self.onNavigate = onNavigate
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            if let url = webView.url {
                onNavigate(url)
            }
        }
    }
}
