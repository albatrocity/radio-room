import AppKit
import Sparkle

/// Finds, downloads, and installs new versions of the app (ADR 0289). Nothing installs during a show.
@MainActor
final class Updater: NSObject, ObservableObject, SPUUpdaterDelegate {
    /// Why an update has to wait, or nil when it can go ahead.
    var reasonToWait: () -> String? = { nil }
    var tellWaiting: (String) -> Void = Updater.showWaiting
    /// True from choosing Install and Relaunch until the app quits for it.
    private(set) var isRelaunching = false
    @Published private(set) var canCheck = false

    private var controller: SPUStandardUpdaterController?

    /// Only released builds have a feed. A build made for testing would be replaced by an older release.
    static func isAvailable(in bundle: Bundle = .main) -> Bool {
        bundle.object(forInfoDictionaryKey: "SUFeedURL") != nil
    }

    func start() {
        guard controller == nil, Self.isAvailable() else { return }
        let controller = SPUStandardUpdaterController(
            startingUpdater: true, updaterDelegate: self, userDriverDelegate: nil
        )
        self.controller = controller
        controller.updater.publisher(for: \.canCheckForUpdates).assign(to: &$canCheck)
        // Sparkle by itself checks once a day. The app is opened for a show, so look each time.
        controller.updater.checkForUpdatesInBackground()
    }

    func check() { controller?.checkForUpdates(nil) }

    // MARK: Rules

    /// A check that the app makes by itself says nothing when it is refused.
    func updater(_ updater: SPUUpdater, mayPerform updateCheck: SPUUpdateCheck) throws {
        try requireNoShow()
    }

    func requireNoShow() throws {
        if let reason = reasonToWait() { throw APIError.message("\(reason) Check for updates after the show.") }
    }

    /// The download can finish after the show has started.
    func updater(
        _ updater: SPUUpdater, shouldPostponeRelaunchForUpdate item: SUAppcastItem,
        untilInvokingBlock installHandler: @escaping () -> Void
    ) -> Bool {
        shouldPostpone()
    }

    func shouldPostpone() -> Bool {
        guard let reason = reasonToWait() else { return false }
        tellWaiting(reason)
        return true
    }

    func updaterWillRelaunchApplication(_ updater: SPUUpdater) { isRelaunching = true }

    /// The co-host kept the app open after all, so the next quit is an ordinary one.
    func relaunchCancelled() { isRelaunching = false }

    private static func showWaiting(_ reason: String) {
        let alert = NSAlert()
        alert.messageText = "The update will wait"
        alert.informativeText = "\(reason) The update is ready and will be installed when you quit Listening Room."
        alert.runModal()
    }
}
