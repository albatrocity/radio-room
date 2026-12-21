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
        context.coordinator.parent = self
        injectSession(into: view)
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        context.coordinator.parent = self
        if view.url != url || context.coordinator.userId != userId {
            context.coordinator.userId = userId
            injectSession(into: view)
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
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
        var parent: RoomWebView
        var userId: String
        init(parent: RoomWebView) {
            self.parent = parent
            self.userId = parent.userId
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
