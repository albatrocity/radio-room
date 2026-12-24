import type { Driver, DriverState } from "./drivers/Driver"
import { LocalDriver } from "./drivers/local"
import type { NowPlayingPublisher } from "./nowPlaying"
import type { Presence } from "./presence"
import type { SpotifyDeviceHost } from "./spotifyDevice"

const STOPPED: DriverState = {
  state: "stopped",
  progressMs: null,
  durationMs: null,
  trackId: null,
}

/** No driver/host to ask, so we have no view of transport rather than a known stop. */
const UNOBSERVED: DriverState = { ...STOPPED, observed: false }

/** mpv is started with --keep-open, so a finished track shows as paused on its last frame, not as ended. */
export function isFinished(state: DriverState): boolean {
  if (state.state !== "paused" || state.progressMs == null || !state.durationMs) return false
  return state.progressMs >= state.durationMs - 250
}

export class Router {
  private active: Driver | null = null
  private meta = new Map<string, { title?: string; artist?: string; album?: string }>()
  /** Wait for observed playing before posting now-playing (ADR 0211). */
  private pendingNowPlayingTrackId: string | null = null

  constructor(
    private readonly drivers: Map<string, Driver>,
    private readonly presence: Presence,
    private readonly nowPlaying: NowPlayingPublisher,
    private readonly roomId: string,
    private readonly spotifyDevice: SpotifyDeviceHost | null = null,
  ) {
    for (const driver of Array.from(drivers.values())) {
      driver.onEnded((trackId: string, reason?: string) => {
        this.nowPlaying.clear(trackId)
        void this.presence.publish({
          type: "ENDED",
          source: driver.source,
          trackId,
          reason,
        })
      })
      driver.onStateChange((state: DriverState) => {
        if (isFinished(state)) this.nowPlaying.clear(state.trackId ?? undefined)
        void this.presence.publish({
          type: "STATE",
          source: driver.source,
          state: state.state,
          progressMs: state.progressMs,
          durationMs: state.durationMs,
          volumePercent: state.volumePercent ?? null,
          trackId: state.trackId ?? null,
        })
        void this.flushDeferredNowPlaying(state)
      })
    }
  }

  private async flushDeferredNowPlaying(state: DriverState): Promise<void> {
    const pendingId = this.pendingNowPlayingTrackId
    if (!pendingId) return
    if (state.state !== "playing") return
    if (
      state.durationMs == null ||
      state.durationMs <= 0 ||
      state.progressMs == null ||
      state.progressMs < 0
    ) {
      return
    }
    if (state.trackId && state.trackId !== pendingId) return
    this.pendingNowPlayingTrackId = null
    const meta = this.meta.get(pendingId) ?? {}
    try {
      await this.nowPlaying.publish(this.roomId, {
        ...meta,
        mediaSource: { type: this.active?.source ?? "local", trackId: pendingId },
      })
    } catch (error) {
      console.warn("[router] deferred now-playing publish failed:", error)
    }
  }

  getDriver(source: string): Driver | undefined {
    return this.drivers.get(source)
  }

  async playTrack(params: {
    source: string
    trackId: string
    title?: string
    artist?: string
    album?: string
    volumePercent?: number
    /** When true, wait for a playing STATE with media before posting (ADR 0211). */
    deferNowPlaying?: boolean
  }): Promise<void> {
    const driver = this.drivers.get(params.source)
    if (!driver) throw new Error(`No driver for source ${params.source}`)

    if (this.active && this.active !== driver) {
      await this.active.pause().catch(() => {})
    }

    // Spotify is not a Driver, so a driver taking over is the only signal the SDK
    // host gets that its blind `getCurrentState()` is expected rather than broken.
    this.spotifyDevice?.markOtherSourceActive()

    let title = params.title
    let artist = params.artist
    let album = params.album
    if (driver instanceof LocalDriver) {
      const resolved = await driver.resolvePlayMeta(params.trackId, {
        title,
        artist,
        album,
      })
      title = resolved.title
      artist = resolved.artist
      album = resolved.album
    }

    this.meta.set(params.trackId, { title, artist, album })

    await driver.load(params.trackId, { title, artist, album })
    if (params.volumePercent != null) {
      await driver.setVolume(params.volumePercent)
    }
    await driver.play()
    this.active = driver

    if (params.deferNowPlaying) {
      this.pendingNowPlayingTrackId = params.trackId
      return
    }

    this.pendingNowPlayingTrackId = null
    await this.nowPlaying.publish(this.roomId, {
      title,
      artist,
      album,
      mediaSource: { type: params.source, trackId: params.trackId },
    })
  }

  /** Renew the Spotify SDK lease before the API commands playback (ADR 0161). */
  async prepareSpotify(trackId?: string): Promise<{ deviceId: string | null; recreated: boolean }> {
    if (!this.spotifyDevice) return { deviceId: null, recreated: false }
    return this.spotifyDevice.prepare(trackId)
  }

  /** Where the music comes from now. Spotify is not a driver, so the last one stays in `active`. */
  playingSource(): string | null {
    if (this.spotifyDevice?.isActive()) return "spotify"
    return this.active?.source ?? null
  }

  async pause(source?: string): Promise<void> {
    const d = source ? this.drivers.get(source) : this.active
    await d?.pause()
  }

  async play(source?: string): Promise<void> {
    const d = source ? this.drivers.get(source) : this.active
    await d?.play()
  }

  async stop(source?: string): Promise<void> {
    const d = source ? this.drivers.get(source) : this.active
    if (!d) return
    if (d.source === "youtube" && "stopPlayback" in d) {
      await (d as import("./drivers/youtube").YoutubeDriver).stopPlayback()
    } else {
      await d.pause()
    }
    if (this.active === d) {
      this.active = null
      this.nowPlaying.clear()
    }
  }

  async seekTo(source: string | undefined, positionMs: number): Promise<void> {
    const d = source ? this.drivers.get(source) : this.active
    await d?.seekTo(positionMs)
  }

  async setVolume(source: string | undefined, percent: number): Promise<void> {
    const d = source ? this.drivers.get(source) : this.active
    await d?.setVolume(percent)
  }

  async getPlayback(source?: string): Promise<DriverState> {
    if (source === "spotify") {
      if (!this.spotifyDevice) return UNOBSERVED
      return this.spotifyDevice.getPlaybackState()
    }

    if (source) {
      const driver = this.drivers.get(source)
      if (!driver) return UNOBSERVED
      return driver.getState()
    }

    if (this.active) {
      return this.active.getState()
    }

    // Spotify is not a Driver; when nothing else is active, surface SDK state if live.
    if (this.spotifyDevice) {
      const sdk = await this.spotifyDevice.getPlaybackState()
      if (sdk.state !== "stopped") return sdk
    }

    return STOPPED
  }

  async notifyNowPlaying(meta: { title?: string; artist?: string; album?: string }): Promise<void> {
    await this.nowPlaying.publish(this.roomId, meta)
  }
}
