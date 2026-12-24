import { spawn, type ChildProcess } from "node:child_process"
import { createInterface } from "node:readline"
import type { Page } from "puppeteer-core"
import { runningPid, stopWithBridge } from "./playerProcesses"

const START_TIMEOUT_MS = 10_000
/** Longer than any wait inside the Spotify page, so only a hung player reaches it. */
const CALL_TIMEOUT_MS = 30_000

/** The part of a puppeteer `Page` that `SpotifyDeviceHost` uses. */
export type SpotifyPage = Pick<Page, "evaluate" | "exposeFunction" | "isClosed"> & {
  goto(url: string, options?: { waitUntil?: "domcontentloaded" }): Promise<unknown>
  /** Only Chrome needs these: to bring its tab up, count as clicked, and correct Spotify's CORS headers. */
  chrome?: Page
}

export type SpotifyPages = {
  openSpotifyPage(): Promise<SpotifyPage>
  close(): Promise<void>
}

type Message = {
  event?: "up" | "sound" | "call" | "crashed" | "failed"
  id?: number
  value?: string | null
  error?: string | null
  pid?: number
  reason?: string
  call?: number
  name?: string
  args?: string
}

/**
 * The Mac app's own Spotify player (ADR 0290): an invisible web view, driven over its stdin and stdout.
 * Opening a page when the last one is gone starts the program again.
 */
export class SpotifyPlayerApp implements SpotifyPages {
  private child: ChildProcess | null = null
  private soundPid: number | null = null
  private endPage: (reason: string) => void = () => {}

  constructor(
    private readonly executable: string,
    private readonly args: string[] = [],
  ) {}

  /** The process whose sound the mixer captures. WebKit's, so it is not a child of the player. */
  pid(): number | null {
    return runningPid(this.child) ? this.soundPid : null
  }

  async openSpotifyPage(): Promise<SpotifyPage> {
    await this.close()
    const child = stopWithBridge(
      spawn(this.executable, this.args, { stdio: ["pipe", "pipe", "inherit"] }),
    )
    this.child = child
    this.soundPid = null

    const waiting = new Map<number, (error: string | null, value?: string | null) => void>()
    const functions = new Map<string, (...args: any[]) => unknown>()
    let lastId = 0
    let closed = false
    let settleStart: (error?: Error) => void = () => {}
    const started = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => settleStart(new Error("the Spotify player did not start")),
        START_TIMEOUT_MS,
      )
      settleStart = (error) => {
        clearTimeout(timer)
        if (error) reject(error)
        else resolve()
      }
    })

    const end = (reason: string) => {
      if (closed) return
      closed = true
      if (this.child === child) this.soundPid = null
      settleStart(new Error(reason))
      for (const settle of Array.from(waiting.values())) settle(reason)
      waiting.clear()
    }
    this.endPage = end
    child.once("error", (e) => end(e.message))
    child.once("exit", (code, signal) => end(`the Spotify player ended (${signal ?? code})`))
    // Writing to a player that has just ended is reported by "exit".
    child.stdin!.on("error", () => {})

    const send = (message: object) => {
      if (!closed) child.stdin!.write(JSON.stringify(message) + "\n")
    }
    const ask = (message: object) =>
      new Promise<string | null>((resolve, reject) => {
        if (closed) return reject(new Error("the Spotify player is not running"))
        const id = ++lastId
        const timer = setTimeout(() => settle("the Spotify player did not answer"), CALL_TIMEOUT_MS)
        const settle = (error: string | null, value?: string | null) => {
          clearTimeout(timer)
          waiting.delete(id)
          if (error) reject(new Error(error))
          else resolve(value ?? null)
        }
        waiting.set(id, settle)
        send({ id, ...message })
      })

    const answerPage = async ({ call, name, args }: Message) => {
      try {
        const value = await functions.get(name ?? "")?.(...JSON.parse(args ?? "[]"))
        send({ op: "answer", call, value: JSON.stringify(value ?? null) })
      } catch (e) {
        send({ op: "answer", call, error: e instanceof Error ? e.message : String(e) })
      }
    }

    createInterface({ input: child.stdout! }).on("line", (line) => {
      let message: Message
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (message.id != null) waiting.get(message.id)?.(message.error ?? null, message.value)
      else if (message.event === "up") settleStart()
      else if (message.event === "failed") end(message.reason ?? "the Spotify player failed")
      else if (message.event === "sound") this.soundPid = message.pid || null
      else if (message.event === "call") void answerPage(message)
      else if (message.event === "crashed") console.warn("[spotify-player] page crashed")
    })

    try {
      await started
    } catch (e) {
      child.kill()
      throw e
    }
    console.log(`[spotify-player] started ${this.executable}`)

    return {
      goto: (url: string) => ask({ op: "goto", url }),
      evaluate: async (fn: unknown, ...args: unknown[]) =>
        JSON.parse(
          (await ask({ op: "evaluate", function: String(fn), args: JSON.stringify(args) })) ?? "null",
        ),
      exposeFunction: async (name: string, fn: unknown) => {
        functions.set(name, fn as (...args: any[]) => unknown)
        await ask({ op: "expose", name })
      },
      isClosed: () => closed,
    } as SpotifyPage
  }

  async close(): Promise<void> {
    this.endPage("the Spotify player was closed")
    // It quits when its input closes.
    this.child?.stdin?.end()
    this.child = null
    this.soundPid = null
  }
}
