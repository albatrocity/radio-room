import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { AudioHTMLAttributes, RefObject } from "react"

export interface LocalVoicemailLoadParams {
  id: string
  /** Presigned GET URL. */
  url: string
  /** Duration hint; WebM blobs without cues report `Infinity` from the element. */
  durationMs: number
  /** Start playing immediately. Browsers allow this after a user click. */
  autoplay: boolean
}

type LoadRequest = LocalVoicemailLoadParams & { nonce: number }

export interface LocalVoicemailAudio {
  /** The row currently loaded, or null. */
  id: string | null
  url: string | null
  playing: boolean
  positionMs: number
  durationMs: number
  error: string | null
  load: (params: LocalVoicemailLoadParams) => void
  togglePlay: () => void
  seek: (positionMs: number) => void
  /** Pause, unload, and reset position/duration/error. */
  stop: () => void
  /** Spread onto a single `<audio>` element rendered by the container. */
  audioProps: AudioHTMLAttributes<HTMLAudioElement> & { ref: RefObject<HTMLAudioElement> }
}

/**
 * Browser-side half of the voicemail player: one hidden `<audio>` element plus
 * position/duration/playing state. Transport-agnostic — the room deck can load
 * a URL with `autoplay: false` while the DJ Mac plays it, then replay locally
 * if the bridge hands playback back.
 */
export function useLocalVoicemailAudio(): LocalVoicemailAudio {
  const audioRef = useRef<HTMLAudioElement>(null)
  const nonceRef = useRef(0)
  const [request, setRequest] = useState<LoadRequest | null>(null)
  const [playing, setPlaying] = useState(false)
  const [positionMs, setPositionMs] = useState(0)
  const [durationMs, setDurationMs] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback((params: LocalVoicemailLoadParams) => {
    nonceRef.current += 1
    setError(null)
    setPlaying(false)
    setPositionMs(0)
    setDurationMs(params.durationMs)
    setRequest({ ...params, nonce: nonceRef.current })
  }, [])

  // Each load request re-loads the element (even for the same URL, so replays
  // start from 0) and optionally starts playback.
  useEffect(() => {
    const el = audioRef.current
    if (!el || !request) return
    el.load()
    if (!request.autoplay) return
    void el.play().catch((err) => {
      console.error("[voicemail-inbox] audio.play() rejected:", err)
      setError("Browser blocked playback. Try the controls directly.")
      setPlaying(false)
    })
  }, [request])

  const stop = useCallback(() => {
    const el = audioRef.current
    if (el) {
      try {
        el.pause()
      } catch {
        /* ignore */
      }
    }
    setRequest(null)
    setPlaying(false)
    setPositionMs(0)
    setDurationMs(0)
    setError(null)
  }, [])

  const togglePlay = useCallback(() => {
    const el = audioRef.current
    if (!el) return
    if (el.paused) {
      void el.play().catch((err) => {
        console.error("[voicemail-inbox] audio.play() rejected:", err)
      })
    } else {
      el.pause()
    }
  }, [])

  const seek = useCallback((value: number) => {
    if (!Number.isFinite(value)) return
    const clamped = Math.max(0, value)
    setPositionMs(clamped)
    const el = audioRef.current
    if (!el) return
    try {
      el.currentTime = clamped / 1000
    } catch (err) {
      console.error("[voicemail-inbox] audio.currentTime failed:", err)
    }
  }, [])

  const audioProps = useMemo<LocalVoicemailAudio["audioProps"]>(
    () => ({
      ref: audioRef,
      src: request?.url,
      preload: "metadata",
      style: { display: "none" },
      onLoadedMetadata: () => {
        const el = audioRef.current
        if (!el) return
        // `duration` can be Infinity on WebM blobs that lack cues/duration
        // metadata; keep the server-provided hint in that case.
        if (Number.isFinite(el.duration) && el.duration > 0) {
          setDurationMs(Math.round(el.duration * 1000))
        }
      },
      onTimeUpdate: () => {
        const el = audioRef.current
        if (el) setPositionMs(Math.round(el.currentTime * 1000))
      },
      onPlay: () => setPlaying(true),
      onPause: () => setPlaying(false),
      onEnded: () => {
        setPlaying(false)
        setPositionMs(0)
      },
      onError: () => {
        // Removing `src` on stop can surface an error event; ignore it.
        if (!audioRef.current?.getAttribute("src")) return
        setError("Playback error. The URL may have expired — try Play again.")
        setPlaying(false)
      },
    }),
    [request?.url],
  )

  return {
    id: request?.id ?? null,
    url: request?.url ?? null,
    playing,
    positionMs,
    durationMs,
    error,
    load,
    togglePlay,
    seek,
    stop,
    audioProps,
  }
}
