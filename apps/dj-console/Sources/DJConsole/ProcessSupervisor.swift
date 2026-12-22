import AppKit
import Darwin
import Foundation

enum ManagedService: String, Codable, CaseIterable {
    case localRemote = "local-remote"
    case navidrome = "navidrome"
    case audioEngine = "audio-engine"

    var title: String {
        switch self {
        case .localRemote: return "local-remote"
        case .navidrome: return "Navidrome"
        case .audioEngine: return "audio engine"
        }
    }
}

/// Stops a service that cannot stay up from being restarted forever.
struct RestartLimit {
    var maximum = 3
    var window: TimeInterval = 300
    private var restarts: [Date] = []

    mutating func allow(at now: Date = Date()) -> Bool {
        restarts.removeAll { now.timeIntervalSince($0) > window }
        guard restarts.count < maximum else { return false }
        restarts.append(now)
        return true
    }
}

/// Starts the local services and notices when one it started dies.
/// Services started some other way, such as from a terminal, are used but never restarted.
@MainActor
final class ProcessSupervisor {
    /// Called when a service this app started exits without being asked to.
    var onCrash: ((ManagedService) -> Void)?

    private struct Child: Codable, Equatable, Sendable {
        var pid: pid_t
        var path: String
    }

    /// Set once the app is quitting, so nothing is restarted or started after that.
    private var stopping = false
    /// The folder Navidrome was started with, when this run started it.
    private var navidromeFolder: String?
    private var watchers: [ManagedService: DispatchSourceProcess] = [:]
    private let recordURL = ConfigStore.directory.appendingPathComponent("services.json")
    private let logDirectory = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Logs/ListeningRoomConsole", isDirectory: true)

    /// Services outlive a crash of the console, so pick up the ones that run started.
    func adoptRunning() {
        for (name, child) in loadRecord() {
            guard let service = ManagedService(rawValue: name) else { continue }
            if Self.path(of: child.pid) == child.path {
                watch(service, pid: child.pid)
            } else {
                record(service, nil)
            }
        }
    }

    func ensureLocalRemote(config: ConsoleConfig) async throws {
        guard let statusURL = URL(string: config.localRemoteURL + "/api/status") else {
            throw APIError.message("Bad local-remote URL")
        }
        if await LocalClient.reachable(statusURL) { return }
        let binary = config.resolvedLocalRemoteBinary
        guard FileManager.default.isExecutableFile(atPath: binary) else {
            throw APIError.message("local-remote was not found. Set its path in Settings → Advanced.")
        }
        try launch(
            .localRemote,
            executable: binary,
            arguments: [],
            cwd: URL(fileURLWithPath: binary).deletingLastPathComponent().path
        )
        try await waitUntilReachable(statusURL, service: .localRemote)
    }

    func ensureNavidrome(config: ConsoleConfig) async throws {
        guard let base = URL(string: config.navidromeURL), let port = base.port else {
            throw APIError.message("The Navidrome URL needs a port")
        }
        let ping = base.appendingPathComponent("ping")
        if await LocalClient.reachable(ping) {
            // Navidrome only reads its music folder at launch.
            guard watchers[.navidrome] != nil, let folder = navidromeFolder, folder != config.musicFolder,
                  FileManager.default.fileExists(atPath: config.musicFolder)
            else { return }
            try await stop(.navidrome)
        }
        let binary = config.resolvedNavidromeBinary
        guard FileManager.default.isExecutableFile(atPath: binary) else {
            throw APIError.message("Navidrome was not found. Set its path in Settings → Advanced.")
        }
        guard FileManager.default.fileExists(atPath: config.musicFolder) else {
            throw APIError.message("Music folder not found: \(config.musicFolder)")
        }
        try FileManager.default.createDirectory(atPath: config.navidromeDataFolder, withIntermediateDirectories: true)
        try launch(
            .navidrome,
            executable: binary,
            arguments: [
                "--address", "127.0.0.1",
                "--port", String(port),
                "--musicfolder", config.musicFolder,
                "--datafolder", config.navidromeDataFolder,
                "--nobanner",
            ],
            cwd: config.navidromeDataFolder
        )
        navidromeFolder = config.musicFolder
        try await waitUntilReachable(ping, service: .navidrome)
    }

    func ensureAudioEngine(config: ConsoleConfig) async throws {
        guard let statusURL = URL(string: config.audioEngineURL + "/api/status") else {
            throw APIError.message("Bad audio engine URL")
        }
        if await LocalClient.reachable(statusURL) { return }
        // One that is still starting has already read its token, so do not replace it.
        if watchers[.audioEngine] != nil { return try await waitUntilReachable(statusURL, service: .audioEngine) }
        let binary = config.resolvedAudioEngineBinary
        guard FileManager.default.isExecutableFile(atPath: binary) else {
            throw APIError.message("The audio engine was not found. Rebuild the app so it is packed with the runtime.")
        }
        try ConfigStore.createEngineToken()
        try launch(
            .audioEngine,
            executable: binary,
            arguments: [
                "--token-file", ConfigStore.engineTokenURL.path,
                "--state-file", ConfigStore.engineStateURL.path,
            ],
            cwd: URL(fileURLWithPath: binary).deletingLastPathComponent().path
        )
        try await waitUntilReachable(statusURL, service: .audioEngine)
    }

    /// Stop one service this app started. Does nothing when it is not running.
    func stop(_ service: ManagedService) async throws {
        guard let child = loadRecord()[service.rawValue], Self.path(of: child.pid) == child.path else { return }
        kill(child.pid, SIGTERM)
        for _ in 0..<50 {
            if watchers[service] == nil { return }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        throw APIError.message("\(service.title) did not stop. Quit the app and open it again")
    }

    /// The services this app started, in this run or an earlier one, that are still running.
    var running: [ManagedService] {
        let record = loadRecord()
        return ManagedService.allCases.filter { service in
            record[service.rawValue].map { Self.path(of: $0.pid) == $0.path } ?? false
        }
    }

    /// Ask everything this app started to stop. local-remote stops Bridge, which closes its own players.
    /// The returned work waits for them, and runs off the main thread because quitting blocks it.
    func beginStopping(bridgePid: pid_t) -> @Sendable () async -> Void {
        stopping = true
        let record = loadRecord()
        let children = running.compactMap { service in record[service.rawValue].map { (service, $0) } }
        for (service, child) in children {
            // local-remote only shuts down cleanly on SIGINT.
            kill(child.pid, service == .localRemote ? SIGINT : SIGTERM)
        }
        let stopsLocalRemote = children.contains { $0.0 == .localRemote }
        return {
            // Bridge alone may take six seconds to disconnect.
            for _ in 0..<100 where children.contains(where: { Self.path(of: $0.1.pid) == $0.1.path }) {
                try? await Task.sleep(nanoseconds: 100_000_000)
            }
            for (_, child) in children where Self.path(of: child.pid) == child.path {
                kill(child.pid, SIGKILL)
            }
            if stopsLocalRemote { await Self.stopOrphanedBridge(pid: bridgePid) }
        }
    }

    /// local-remote cannot stop its Bridge child when it crashes. The orphan keeps the port, so a new
    /// Bridge could never start. Only a Node process whose parent is gone is stopped.
    nonisolated static func stopOrphanedBridge(pid: pid_t) async {
        guard pid > 1, Self.parent(of: pid) == 1,
              let path = Self.path(of: pid), (path as NSString).lastPathComponent == "node"
        else { return }
        kill(pid, SIGTERM)
        for _ in 0..<60 where Self.path(of: pid) == path {
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        if Self.path(of: pid) == path { kill(pid, SIGKILL) }
    }

    nonisolated func appRunning(bundleId: String) -> Bool {
        NSWorkspace.shared.runningApplications.contains {
            $0.bundleIdentifier?.caseInsensitiveCompare(bundleId) == .orderedSame
        }
    }

    // MARK: Watching

    private func watch(_ service: ManagedService, pid: pid_t) {
        watchers[service]?.cancel()
        let source = DispatchSource.makeProcessSource(identifier: pid, eventMask: .exit, queue: .main)
        source.setEventHandler { [weak self] in
            MainActor.assumeIsolated { self?.exited(service, pid: pid) }
        }
        watchers[service] = source
        source.resume()
        // It may have exited before the source was listening.
        if Self.path(of: pid) == nil { exited(service, pid: pid) }
    }

    private func exited(_ service: ManagedService, pid: pid_t) {
        guard let source = watchers.removeValue(forKey: service) else { return }
        source.cancel()
        record(service, nil)
        var status: Int32 = 0
        // Reap our own child. A service adopted from an earlier run has no status to read.
        let reaped = waitpid(pid, &status, WNOHANG) == pid
        if stopping { return }
        // A clean exit, or a polite signal, means someone asked it to stop.
        if reaped && (status == 0 || [SIGHUP, SIGINT, SIGTERM].contains(status & 0x7f)) { return }
        onCrash?(service)
    }

    private func loadRecord() -> [String: Child] {
        guard let data = try? Data(contentsOf: recordURL) else { return [:] }
        return (try? JSONDecoder().decode([String: Child].self, from: data)) ?? [:]
    }

    private func record(_ service: ManagedService, _ child: Child?) {
        var all = loadRecord()
        all[service.rawValue] = child
        try? FileManager.default.createDirectory(at: ConfigStore.directory, withIntermediateDirectories: true)
        try? JSONEncoder().encode(all).write(to: recordURL, options: .atomic)
    }

    private nonisolated static func path(of pid: pid_t) -> String? {
        var buffer = [CChar](repeating: 0, count: Int(4 * MAXPATHLEN))
        return proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : nil
    }

    private nonisolated static func parent(of pid: pid_t) -> pid_t? {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return nil }
        return pid_t(info.pbi_ppid)
    }

    // MARK: Launching

    private func waitUntilReachable(_ url: URL, service: ManagedService) async throws {
        for _ in 0..<40 {
            if await LocalClient.reachable(url) { return }
            if watchers[service] == nil { break }
            try await Task.sleep(nanoseconds: 250_000_000)
        }
        throw APIError.message("\(service.title) did not start. Its log is in \(logURL(service).path)")
    }

    private func logURL(_ service: ManagedService) -> URL {
        logDirectory.appendingPathComponent(service.rawValue + ".log")
    }

    /// Keep one previous log, so a long-running service cannot fill the disk across launches.
    private func prepareLog(_ service: ManagedService) -> String {
        let manager = FileManager.default
        try? manager.createDirectory(at: logDirectory, withIntermediateDirectories: true)
        let url = logURL(service)
        let size = (try? manager.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
        if size > 5_000_000 {
            let old = url.appendingPathExtension("old")
            try? manager.removeItem(at: old)
            try? manager.moveItem(at: url, to: old)
        }
        return url.path
    }

    /// Start a child in its own session, so a crash of the console does not take playback off air.
    private func launch(_ service: ManagedService, executable: String, arguments: [String], cwd: String) throws {
        guard !stopping else { throw APIError.message("The app is quitting") }
        var attr: posix_spawnattr_t?
        posix_spawnattr_init(&attr)
        // Children must not inherit the console's sockets and files.
        posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETSID | POSIX_SPAWN_CLOEXEC_DEFAULT))
        defer { posix_spawnattr_destroy(&attr) }

        var fileActions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&fileActions)
        posix_spawn_file_actions_addchdir_np(&fileActions, cwd)
        posix_spawn_file_actions_addopen(&fileActions, 0, "/dev/null", O_RDONLY, 0)
        posix_spawn_file_actions_addopen(&fileActions, 1, prepareLog(service), O_WRONLY | O_CREAT | O_APPEND, 0o600)
        posix_spawn_file_actions_adddup2(&fileActions, 1, 2)
        defer { posix_spawn_file_actions_destroy(&fileActions) }

        var argv: [UnsafeMutablePointer<CChar>?] = ([executable] + arguments).map { strdup($0) }
        argv.append(nil)
        defer { argv.forEach { free($0) } }

        var pid: pid_t = 0
        let result = posix_spawn(&pid, executable, &fileActions, &attr, &argv, environ)
        if result != 0 {
            throw APIError.message("Could not start \(service.title): \(String(cString: strerror(result)))")
        }
        record(service, Child(pid: pid, path: Self.path(of: pid) ?? executable))
        watch(service, pid: pid)
    }
}
