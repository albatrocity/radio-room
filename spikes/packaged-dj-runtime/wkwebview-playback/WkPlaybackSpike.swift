import Cocoa
import WebKit

let outDir = URL(fileURLWithPath: "/tmp/lr-wkwebview-spike/out")
let tokenPath = "/tmp/lr-wkwebview-spike/token"
let baseURL = "http://127.0.0.1:18770"
let deviceName = "LR WKWebView Spike"

func writeJSON(_ name: String, _ obj: Any) {
    let url = outDir.appendingPathComponent(name)
    let data = try! JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys])
    try! data.write(to: url)
}

func appendLog(_ line: String) {
    let url = outDir.appendingPathComponent("spike.log")
    let stamped = ISO8601DateFormatter().string(from: Date()) + " " + line + "\n"
    if let handle = try? FileHandle(forWritingTo: url) {
        handle.seekToEndOfFile()
        handle.write(stamped.data(using: .utf8)!)
        try? handle.close()
    } else {
        try? stamped.write(to: url, atomically: true, encoding: .utf8)
    }
    fputs(stamped, stderr)
}

func readToken() -> String {
    (try? String(contentsOfFile: tokenPath, encoding: .utf8))?
        .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
}

final class TokenHandler: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        let token = readToken()
        if token.isEmpty {
            replyHandler(nil, "empty token")
        } else {
            replyHandler(token, nil)
        }
    }
}

final class LogHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        appendLog("js: \(message.body)")
    }
}

final class SpikeApp: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    let tokenHandler = TokenHandler()
    let logHandler = LogHandler()
    var mode = "youtube"
    var videoId = "jNQXAC9IVRw"

    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = CommandLine.arguments
        if let idx = args.firstIndex(of: "--mode"), idx + 1 < args.count {
            mode = args[idx + 1]
        }
        if let idx = args.firstIndex(of: "--video"), idx + 1 < args.count {
            videoId = args[idx + 1]
        }

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        if #available(macOS 11.0, *) {
            config.defaultWebpagePreferences.allowsContentJavaScript = true
        }
        config.userContentController.addScriptMessageHandler(tokenHandler, contentWorld: .page, name: "spotifyToken")
        config.userContentController.add(logHandler, name: "spikeLog")

        let inject = """
        window.__bridgeGetSpotifyToken = function() {
          return window.webkit.messageHandlers.spotifyToken.postMessage('get');
        };
        window.__bridgeSpotifyReady = function(id) {
          window.webkit.messageHandlers.spikeLog.postMessage('spotify-ready ' + id);
        };
        window.__bridgeSpotifyError = function(kind, msg) {
          window.webkit.messageHandlers.spikeLog.postMessage('spotify-error ' + kind + ' ' + msg);
        };
        window.__bridgeSpotifyNotReady = function(id) {
          window.webkit.messageHandlers.spikeLog.postMessage('spotify-not-ready ' + id);
        };
        (function() {
          var wrap = function(level) {
            var orig = console[level];
            console[level] = function() {
              try {
                window.webkit.messageHandlers.spikeLog.postMessage(level + ': ' + Array.from(arguments).join(' '));
              } catch (e) {}
              return orig.apply(console, arguments);
            };
          };
          wrap('log'); wrap('warn'); wrap('error');
          window.addEventListener('error', function(ev) {
            window.webkit.messageHandlers.spikeLog.postMessage('window-error ' + ev.message);
          });
        })();
        """
        config.userContentController.addUserScript(
            WKUserScript(source: inject, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        )

        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 960, height: 640), configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        if #available(macOS 13.3, *) {
            webView.isInspectable = true
        }

        window = NSWindow(
            contentRect: NSRect(x: 80, y: 80, width: 960, height: 640),
            styleMask: [.titled, .closable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "WKWebView playback spike (\(mode))"
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        writeJSON("status.json", ["phase": "launching", "mode": mode])
        probeCapabilities()
        loadMode()
        startCommandLoop()
    }

    func probeCapabilities() {
        let js = """
        ({
          href: location.href,
          ua: navigator.userAgent,
          hasEme: typeof navigator.requestMediaKeySystemAccess === 'function',
          fairplay: !!(window.WebKitMediaKeys || window.MediaKeys),
          mediaKeys: typeof MediaKeys !== 'undefined'
        })
        """
        webView.evaluateJavaScript(js) { result, error in
            if let error {
                appendLog("capability probe failed: \(error.localizedDescription)")
            } else {
                appendLog("pre-nav capabilities \(String(describing: result))")
            }
        }
    }

    func loadMode() {
        let path = mode == "spotify" ? "/spotify.html" : "/youtube.html"
        let url = URL(string: baseURL + path)!
        appendLog("loading \(url.absoluteString)")
        webView.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        appendLog("didFinish \(webView.url?.absoluteString ?? "")")
        if mode == "youtube" {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                self.eval("window.__loadVideo && window.__loadVideo('\(self.videoId)')")
            }
        }
        if mode == "spotify" {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                self.eval("document.body && document.body.click()")
                self.eval("window.__spotifyPlayer && window.__spotifyPlayer.activateElement && window.__spotifyPlayer.activateElement()")
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        appendLog("nav fail \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        appendLog("provisional fail \(error.localizedDescription)")
    }

    func eval(_ js: String, done: ((Any?) -> Void)? = nil) {
        webView.evaluateJavaScript(js) { result, error in
            if let error {
                appendLog("eval error: \(error.localizedDescription) js=\(js)")
            }
            done?(result)
        }
    }

    func snapshot(done: @escaping ([String: Any]) -> Void) {
        if mode == "youtube" {
            let js = """
            ({
              ready: !!window.__ytReady,
              state: window.__getState ? window.__getState() : null,
              ended: !!window.__ytEnded,
              href: location.href,
              hasEme: typeof navigator.requestMediaKeySystemAccess === 'function'
            })
            """
            webView.evaluateJavaScript(js) { result, error in
                var payload: [String: Any] = ["mode": "youtube"]
                if let error { payload["error"] = error.localizedDescription }
                if let dict = result as? [String: Any] {
                    payload.merge(dict) { _, new in new }
                }
                done(payload)
            }
            return
        }

        let js = """
        (async () => {
          const player = window.__spotifyPlayer;
          let current = null;
          let volume = null;
          if (player) {
            try { current = await player.getCurrentState(); } catch (e) { current = { error: String(e) }; }
            try { volume = await player.getVolume(); } catch (e) {}
          }
          let eme = { fairplay: false, widevine: false, fairplayError: null, widevineError: null };
          try {
            await navigator.requestMediaKeySystemAccess('com.apple.fps.1_0', [{
              initDataTypes: ['sinf','skd','cenc'],
              audioCapabilities: [{ contentType: 'audio/mp4; codecs=\"mp4a.40.2\"' }]
            }]);
            eme.fairplay = true;
          } catch (e) { eme.fairplayError = String(e); }
          try {
            await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
              initDataTypes: ['cenc'],
              audioCapabilities: [{ contentType: 'audio/mp4; codecs=\"mp4a.40.2\"' }]
            }]);
            eme.widevine = true;
          } catch (e) { eme.widevineError = String(e); }
          const status = document.getElementById('status') ? document.getElementById('status').textContent : null;
          return {
            href: location.href,
            ua: navigator.userAgent,
            status,
            hasPlayer: !!player,
            current,
            volume,
            eme,
            sdk: typeof Spotify !== 'undefined'
          };
        })()
        """
        if #available(macOS 11.0, *) {
            webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
                var payload: [String: Any] = ["mode": "spotify"]
                switch result {
                case .success(let value):
                    if let dict = value as? [String: Any] {
                        payload.merge(dict) { _, new in new }
                    } else {
                        payload["raw"] = String(describing: value)
                    }
                case .failure(let error):
                    payload["error"] = error.localizedDescription
                }
                done(payload)
            }
        } else {
            done(["mode": "spotify", "error": "callAsyncJavaScript unavailable"])
        }
    }

    func startCommandLoop() {
        Timer.scheduledTimer(withTimeInterval: 0.4, repeats: true) { [weak self] _ in
            self?.pollCommand()
            self?.publishStatus()
        }
    }

    func publishStatus() {
        snapshot { payload in
            var next = payload
            next["phase"] = "running"
            writeJSON("status.json", next)
        }
    }

    func pollCommand() {
        let url = outDir.appendingPathComponent("command.json")
        guard let data = try? Data(contentsOf: url),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let cmd = obj["cmd"] as? String
        else { return }
        try? FileManager.default.removeItem(at: url)
        appendLog("command \(cmd)")
        switch cmd {
        case "yt-play":
            eval("window.__play && window.__play()")
        case "yt-pause":
            eval("window.__pause && window.__pause()")
        case "yt-load":
            if let id = obj["videoId"] as? String {
                eval("window.__loadVideo && window.__loadVideo('\(id)')")
            }
        case "spotify-activate":
            eval("document.body && document.body.click()")
            eval("window.__spotifyPlayer && window.__spotifyPlayer.activateElement && window.__spotifyPlayer.activateElement()")
        case "spotify-pause":
            eval("window.__spotifyPlayer && window.__spotifyPlayer.pause()")
        case "spotify-resume":
            eval("window.__spotifyPlayer && window.__spotifyPlayer.resume()")
        case "spotify-recreate":
            eval("window.__spotifyRecreatePlayer && window.__spotifyRecreatePlayer()")
        case "reload":
            loadMode()
        case "quit":
            NSApp.terminate(nil)
        default:
            appendLog("unknown command \(cmd)")
        }
    }
}

let app = NSApplication.shared
let delegate = SpikeApp()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
