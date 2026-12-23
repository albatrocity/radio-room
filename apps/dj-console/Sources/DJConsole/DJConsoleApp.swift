import AppKit
import SwiftUI

@main
struct DJConsoleApp: App {
    @NSApplicationDelegateAdaptor(ConsoleAppDelegate.self) private var appDelegate
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup("Listening Room") {
            Group {
                if model.showWizard || model.user == nil || model.config.lastRoomId.isEmpty {
                    WizardView()
                } else {
                    ConsoleView()
                }
            }
            .environmentObject(model)
            .onAppear { appDelegate.model = model }
            .frame(minWidth: 860, minHeight: 600)
            .sheet(isPresented: Binding(
                get: { model.oauthURL != nil },
                set: { if !$0 { model.dismissServiceOAuth() } }
            )) {
                if let url = model.oauthURL {
                    OAuthWebView(
                        url: url,
                        cookies: model.cookiesForWebView(),
                        onNavigate: { url in
                            Task { @MainActor in
                                model.handleOAuthNavigation(url)
                            }
                        }
                    )
                    .frame(minWidth: 720, minHeight: 640)
                }
            }
        }
        .commands {
            CommandGroup(replacing: .newItem) {}
            CommandMenu("Show") {
                ForEach(Array(ConsolePage.pages(for: model.config.mode).enumerated()), id: \.element) { index, page in
                    Button(page.title) { model.page = page }
                        .keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: .command)
                }
                Divider()
                if model.config.mode == .simple {
                    Button("Stop All Sounds") { model.board.stopAll() }
                        .keyboardShortcut(".", modifiers: .command)
                }
                Button("Start Services") {
                    Task { await model.startServices() }
                }
                .keyboardShortcut("r", modifiers: .command)
                Button("Switch Room…") { model.openSetup(.room) }
                    .keyboardShortcut("o", modifiers: .command)
            }
        }

        Settings {
            MacSettingsView().environmentObject(model)
        }
    }
}

/// Quitting stops the services this app started, so nothing is left playing with no window to control it.
@MainActor
final class ConsoleAppDelegate: NSObject, NSApplicationDelegate {
    weak var model: AppModel?
    var confirmQuit: ([ManagedService], MixerModel) -> Bool = ConsoleAppDelegate.askToQuit

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let model, !model.supervisor.running.isEmpty else { return .terminateNow }
        guard confirmQuit(model.supervisor.running, model.mixer) else { return .terminateCancel }
        let finishStopping = model.supervisor.beginStopping(bridgePid: model.bridgePid)
        Task.detached {
            await finishStopping()
            // AppKit runs the main thread in modal mode until it gets this answer.
            RunLoop.main.perform(inModes: [.modalPanel, .common]) {
                MainActor.assumeIsolated { NSApp.reply(toApplicationShouldTerminate: true) }
            }
            CFRunLoopWakeUp(CFRunLoopGetMain())
        }
        return .terminateLater
    }

    private static func askToQuit(_ services: [ManagedService], mixer: MixerModel) -> Bool {
        let names = services.flatMap { $0 == .localRemote ? [$0.title, "Bridge"] : [$0.title] }
        let alert = NSAlert()
        alert.messageText = mixer.isOnAir ? "You are on air. Quit anyway?" : "Quit Listening Room?"
        alert.informativeText = (mixer.isOnAir ? "The broadcast will end for every listener. " : "")
            + "This also stops \(names.formatted(.list(type: .and))). Music playing from this Mac will stop."
            + (mixer.isRecording ? " The recording will end and be saved." : "")
        alert.addButton(withTitle: "Quit")
        alert.addButton(withTitle: "Cancel")
        return alert.runModal() == .alertFirstButtonReturn
    }
}
