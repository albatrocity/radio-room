import type { ChildProcess } from "node:child_process"

const players = new Set<ChildProcess>()
let hooked = false

function killPlayers() {
  for (const child of players) child.kill()
}

/**
 * Stop this player when Bridge exits, however far a connect had got. Without this, an mpv started
 * by a connect that never finished keeps running with nothing to control it.
 */
export function stopWithBridge<T extends ChildProcess>(child: T): T {
  if (!hooked) {
    hooked = true
    process.once("exit", killPlayers)
  }
  players.add(child)
  child.once("exit", () => players.delete(child))
  child.once("error", () => players.delete(child))
  return child
}
