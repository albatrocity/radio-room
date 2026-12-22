import { readFileSync } from "node:fs"
import type { DriverState } from "./Driver"
import {
  isHttpsUrl,
  type ClipPlayer,
  type UrlPlaybackMode,
  type UrlPlaybackParams,
} from "./clipPlayer"

/** Written by the Mac app in Simple mode. */
export type AudioEngineConfig = {
  url: string
  /** The app makes a new token for each engine launch, so the file is read on every call. */
  tokenFile: string
}

type EngineClipState = {
  state: DriverState["state"]
  progressMs: number | null
  durationMs: number | null
  observed: boolean
  problem: string | null
  /** Only in the answer to GET. */
  ready?: boolean
}

const TIMEOUT_MS = 3000
const SPEECH_POLL_MS = 200

const UNOBSERVED: DriverState = {
  state: "stopped",
  progressMs: null,
  durationMs: null,
  trackId: null,
  observed: false,
}

/** One of the audio engine's clip players (ADR 0282). */
export class EngineClips implements ClipPlayer {
  constructor(
    private readonly player: "speech" | "ducked" | "dry",
    private readonly getEngine: () => AudioEngineConfig,
  ) {}

  private async call(method: "GET" | "POST", action = "", body?: object): Promise<EngineClipState> {
    const { url, tokenFile } = this.getEngine()
    // The token must not leave this Mac.
    if (new URL(url).hostname !== "127.0.0.1") throw new Error("The audio engine must be on this Mac")
    let res: Response
    try {
      res = await fetch(`${url}/api/clips/${this.player}${action}`, {
        method,
        headers: {
          Authorization: `Bearer ${readFileSync(tokenFile, "utf8").trim()}`,
          ...(body && { "Content-Type": "application/json" }),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw new Error("The mixer is not running. Start it in the Listening Room app.")
    }
    if (!res.ok) {
      const refusal = (await res.json().catch(() => null)) as { error?: string } | null
      throw new Error(refusal?.error ?? `The audio engine answered ${res.status}`)
    }
    return (await res.json()) as EngineClipState
  }

  async play(params: UrlPlaybackParams): Promise<{ queued: true; mode: UrlPlaybackMode }> {
    const mode: UrlPlaybackMode = params.mode === "enqueue" ? "enqueue" : "replace"
    if (!isHttpsUrl(params.url)) throw new Error("Only https:// URLs are allowed")
    await this.call("POST", "", { source: params.url, enqueue: mode === "enqueue" })
    return { queued: true, mode }
  }

  /** Play a file on this Mac. Resolves when it is over, so the caller can delete it. */
  async playFile(path: string): Promise<void> {
    let state = await this.call("POST", "", { source: path })
    while (state.state === "playing") {
      await new Promise((r) => setTimeout(r, SPEECH_POLL_MS))
      state = await this.call("GET")
    }
    if (state.problem) throw new Error(state.problem)
  }

  /** Throws when nothing can be played. */
  async check(): Promise<void> {
    const { ready } = await this.call("GET")
    if (!ready) throw new Error("The mixer has no audio device")
  }

  // Like the mpv players, transport is best effort: `getState` tells the truth afterwards.
  private async move(action: string, body?: object): Promise<void> {
    await this.call("POST", action, body).catch((e: Error) => {
      console.warn(`[clips] ${this.player}${action}: ${e.message}`)
    })
  }

  pause() {
    return this.move("/pause")
  }

  resume() {
    return this.move("/resume")
  }

  stop() {
    return this.move("/stop")
  }

  seekTo(ms: number) {
    return this.move("/seek", { positionMs: Math.max(0, Math.round(ms) || 0) })
  }

  async getState(): Promise<DriverState> {
    try {
      const { state, progressMs, durationMs, observed } = await this.call("GET")
      return { state, progressMs, durationMs, trackId: null, ...(!observed && { observed }) }
    } catch {
      return { ...UNOBSERVED }
    }
  }
}
