// Stand-in for the console app: starts the engine as a child, like ProcessSupervisor does.
import Foundation
let p = Process()
p.executableURL = Bundle.main.resourceURL!.appendingPathComponent("engine")
p.arguments = Array(CommandLine.arguments.dropFirst())
try! p.run(); p.waitUntilExit(); exit(p.terminationStatus)
