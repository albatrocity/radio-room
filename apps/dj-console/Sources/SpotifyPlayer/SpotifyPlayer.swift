// Plays Spotify for Bridge in an invisible web view (ADR 0290). Bridge starts it and drives it over stdin and
// stdout, one JSON object per line. It is an app of its own so its sound can be captured without the room view's.
import AppKit
import WebKit

@main
@MainActor
final class SpotifyPlayer: NSObject, NSApplicationDelegate {
    private static let shared = SpotifyPlayer()

    static func main() {
        NSApplication.shared.delegate = shared
        NSApplication.shared.setActivationPolicy(.accessory)
        NSApplication.shared.run()
    }

    private var web: WKWebView!
    private var window: NSWindow!
    private var activity: Any?
    private var soundProcess: Int32 = 0
    private var loading: Any?
    private var questions: [Int: (Any?, String?) -> Void] = [:]
    private var lastQuestion = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        activity = ProcessInfo.processInfo.beginActivity(
            options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason: "Playing music"
        )
        let configuration = WKWebViewConfiguration()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.preferences.inactiveSchedulingPolicy = .none
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "bridge")
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 480, height: 320), configuration: configuration)
        web.navigationDelegate = self
        guard web.responds(to: Private.soundProcess), web.responds(to: Private.occlusion) else {
            return fail("this version of macOS does not say which process plays the sound")
        }
        showInvisibly()
        Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
            MainActor.assumeIsolated { self.reportSoundProcess() }
        }
        Thread { Self.readCommands() }.start()
        Self.say(["event": "up"])
    }

    /// WebKit slows the timers of a page that nobody can see, so the window is on screen and transparent.
    private func showInvisibly() {
        window = NSWindow(contentRect: web.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = web
        typealias SetFlag = @convention(c) (AnyObject, Selector, Bool) -> Void
        unsafeBitCast(web.method(for: Private.occlusion), to: SetFlag.self)(web, Private.occlusion, false)
        window.alphaValue = 0
        window.ignoresMouseEvents = true
        window.hasShadow = false
        window.isExcludedFromWindowsMenu = true
        window.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary]
        window.orderBack(nil)
    }

    /// The process that plays is WebKit's, is not a child of this one, and is replaced if it crashes.
    private func reportSoundProcess() {
        let pid = (web.value(forKey: "_gpuProcessIdentifier") as? NSNumber)?.int32Value ?? 0
        guard pid != soundProcess else { return }
        soundProcess = pid
        Self.say(["event": "sound", "pid": pid])
    }

    private func fail(_ reason: String) {
        Self.say(["event": "failed", "reason": reason])
        exit(1)
    }

    // MARK: Pipe

    private nonisolated static func say(_ message: [String: Any]) {
        guard var line = try? JSONSerialization.data(withJSONObject: message) else { return }
        line.append(10)
        try? FileHandle.standardOutput.write(contentsOf: line)
    }

    /// The pipe closes when Bridge ends, however it ends.
    private nonisolated static func readCommands() {
        while let line = readLine() {
            guard let command = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
            DispatchQueue.main.async { MainActor.assumeIsolated { shared.run(command) } }
        }
        exit(0)
    }

    private func run(_ command: [String: Any]) {
        let id = command["id"] ?? NSNull()
        let answer = { (value: Any?, error: String?) in Self.answer(id, value, error) }
        let text = { (key: String) in command[key] as? String ?? "" }
        switch command["op"] as? String {
        case "goto":
            guard let url = URL(string: text("url")), Self.isBridge(url) else {
                return answer(nil, "only Bridge's own page can be opened")
            }
            if let earlier = loading { Self.answer(earlier, nil, "another page was opened") }
            loading = id
            web.load(URLRequest(url: url))
        case "expose":
            let script = Self.functionScript(named: text("name"))
            web.configuration.userContentController.addUserScript(
                WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
            web.evaluateJavaScript(script) { _, _ in answer(nil, nil) }
        case "evaluate":
            let body = "const r = await (\(text("function")))(...JSON.parse(args)); return JSON.stringify(r ?? null)"
            web.callAsyncJavaScript(body, arguments: ["args": text("args")], in: nil, in: .page) { result in
                switch result {
                case .success(let value):
                    answer(value, nil)
                case .failure(let error):
                    let detail = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
                    answer(nil, detail ?? error.localizedDescription)
                }
            }
        case "answer":
            guard let number = command["call"] as? Int else { return }
            questions.removeValue(forKey: number)?(command["value"] as? String, command["error"] as? String)
        default:
            answer(nil, "unknown command")
        }
    }

    private nonisolated static func answer(_ id: Any, _ value: Any?, _ error: String?) {
        say(["id": id, "value": value ?? NSNull(), "error": error ?? NSNull()])
    }

    /// A function in the page that Bridge answers. The page gets a promise.
    private static func functionScript(named name: String) -> String {
        let quoted = String(decoding: try! JSONEncoder().encode(name), as: UTF8.self)
        return """
        window[\(quoted)] = (...args) => window.webkit.messageHandlers.bridge
          .postMessage({ name: \(quoted), args: JSON.stringify(args) }).then((reply) => JSON.parse(reply)); 0
        """
    }

    private static func isBridge(_ url: URL) -> Bool { url.scheme == "http" && url.host == "127.0.0.1" }

    private func loaded(_ error: String?) {
        guard let id = loading else { return }
        loading = nil
        Self.answer(id, nil, error)
    }

    private enum Private {
        static let soundProcess = NSSelectorFromString("_gpuProcessIdentifier")
        static let occlusion = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
    }
}

extension SpotifyPlayer: WKNavigationDelegate {
    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) { loaded(nil) }

    func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // Cancelled by a newer page, which will answer for itself.
        if (error as NSError).code != NSURLErrorCancelled { loaded(error.localizedDescription) }
    }

    func webView(_ web: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { loaded(error.localizedDescription) }
    }

    /// Bridge opens the page again once it sees that the player is gone.
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) {
        loaded("the page crashed")
        Self.say(["event": "crashed"])
    }
}

extension SpotifyPlayer: WKScriptMessageHandlerWithReply {
    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard let body = message.body as? [String: Any], let name = body["name"], let args = body["args"],
              message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "127.0.0.1"
        else { return replyHandler(nil, "refused") }
        lastQuestion += 1
        questions[lastQuestion] = replyHandler
        Self.say(["event": "call", "call": lastQuestion, "name": name, "args": args])
    }
}
