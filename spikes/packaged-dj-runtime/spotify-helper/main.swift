// Hidden web view driven over stdin/stdout, one JSON object per line. Ends when stdin closes.
import Cocoa
import WebKit
func say(_ o: [String: Any]) { var d = try! JSONSerialization.data(withJSONObject: o, options: [.fragmentsAllowed]); d.append(10); FileHandle.standardOutput.write(d) }
final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
  var web: WKWebView!, win: NSWindow!, gpu: Int32 = -1, nav: Any?, calls: [Int: (Any?, String?) -> Void] = [:], n = 0, keep: Any?
  func applicationDidFinishLaunching(_: Notification) {
    keep = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason: "Playing music")
    let c = WKWebViewConfiguration(); c.mediaTypesRequiringUserActionForPlayback = []
    c.preferences.inactiveSchedulingPolicy = .none
    c.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "bridge")
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: 480, height: 320), configuration: c); web.navigationDelegate = self
    win = NSWindow(contentRect: web.frame, styleMask: [.titled], backing: .buffered, defer: false); win.contentView = web
    let sel = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
    if web.responds(to: sel) { typealias F = @convention(c) (AnyObject, Selector, Bool) -> Void; unsafeBitCast(web.method(for: sel), to: F.self)(web, sel, false) }
    // Invisible, but on screen as far as WebKit knows.
    win.styleMask = [.borderless]; win.alphaValue = 0; win.ignoresMouseEvents = true; win.hasShadow = false; win.isExcludedFromWindowsMenu = true
    win.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary]; win.orderBack(nil)
    Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in self.report() }
    Thread { while let l = readLine() { if let d = try? JSONSerialization.jsonObject(with: Data(l.utf8)) as? [String: Any] { DispatchQueue.main.async { self.run(d) } } }
      DispatchQueue.main.async { NSApp.terminate(nil) } }.start()
    say(["event": "up", "pid": getpid()])
  }
  func report() { let p = (web.value(forKey: "_gpuProcessIdentifier") as? NSNumber)?.int32Value ?? 0; if p != gpu { gpu = p; say(["event": "sound", "pid": p]) } }
  func run(_ d: [String: Any]) {
    let id = d["id"] ?? NSNull()
    func done(_ v: Any?, _ e: String?) { say(["id": id, "value": v ?? NSNull(), "error": e as Any? ?? NSNull()]) }
    switch d["op"] as? String {
    case "goto": nav = id; web.load(URLRequest(url: URL(string: d["url"] as! String)!))
    case "expose": let name = d["name"] as! String
      let js = "window[\(String(reflecting: name))]=(...a)=>window.webkit.messageHandlers.bridge.postMessage({name:\(String(reflecting: name)),args:JSON.stringify(a)}).then(r=>JSON.parse(r));"
      web.configuration.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)); web.evaluateJavaScript(js + "0") { _, _ in done(nil, nil) }
    case "eval": web.callAsyncJavaScript("const r = await (\(d["fn"] as! String))(...JSON.parse(a)); return JSON.stringify(r === undefined ? null : r)", arguments: ["a": d["args"] as! String], in: nil, in: .page) {
        switch $0 { case .success(let v): done(v, nil); case .failure(let e): done(nil, ((e as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String) ?? e.localizedDescription) } }
    case "answer": calls.removeValue(forKey: d["call"] as! Int)?(d["value"] as? String, d["error"] as? String)
    case "crash": kill(gpu, SIGKILL)
    default: done(nil, "unknown") } }
  func webView(_: WKWebView, didFinish _: WKNavigation!) { if let i = nav { nav = nil; say(["id": i, "value": NSNull(), "error": NSNull()]) } }
  func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError e: Error) { if let i = nav { nav = nil; say(["id": i, "value": NSNull(), "error": e.localizedDescription]) } }
  func webViewWebContentProcessDidTerminate(_: WKWebView) { say(["event": "crashed"]) }
  func userContentController(_: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    guard let b = m.body as? [String: Any] else { return replyHandler(nil, "bad") }; n += 1; calls[n] = replyHandler; say(["event": "call", "call": n, "name": b["name"]!, "args": b["args"]!]) }
}
let app = NSApplication.shared, me = App(); app.delegate = me; app.setActivationPolicy(.accessory); app.run()
