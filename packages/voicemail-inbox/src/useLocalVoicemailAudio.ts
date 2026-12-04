import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { AudioHTMLAttributes, RefObject } from "react"

import { VOICEMAIL_MAX_BYTES } from "@repo/types"

import { repairVoicemailWebm } from "./repairWebm"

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

function isDomException(err: unknown, name: string): boolean {
  return typeof err === "object" && err !== null && "name" in err && err.name === name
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
  const requestRef = useRef<LoadRequest | null>(null)
  const blobUrlRef = useRef<string | null>(null)
  const repairRef = useRef<Promise<boolean> | null>(null)
  const [request, setRequest] = useState<LoadRequest | null>(null)
  const [overrideSrc, setOverrideSrc] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [positionMs, setPositionMs] = useState(0)
  const [durationMs, setDurationMs] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const revokeBlob = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current)
      blobUrlRef.current = null
    }
  }, [])

  useEffect(() => revokeBlob, [revokeBlob])

  const reportPlaybackError = useCallback(() => {
    setError("Playback error. The URL may have expired — try Play again.")
    setPlaying(false)
  }, [])

  /**
   * Desktop Chrome recordings uploaded before the container repair fail in
   * Safari. Fetch the object (S3 CORS allows GET from the app origins), patch
   * the cluster size, and play the blob. Returns true when a patched blob was
   * installed. One attempt per load.
   */
  const attemptRepair = useCallback((): Promise<boolean> => {
    if (blobUrlRef.current) return Promise.resolve(false)
    if (repairRef.current) return repairRef.current
    const current = requestRef.current
    if (!current) return Promise.resolve(false)
    const gen = current.nonce
    const remoteUrl = current.url
    const pending = (async () => {
      try {
        const res = await fetch(remoteUrl)
        if (!res.ok) return false
        const buf = new Uint8Array(await res.arrayBuffer())
        if (buf.byteLength > VOICEMAIL_MAX_BYTES) return false
        if (requestRef.current?.nonce !== gen) return false
        const repaired = repairVoicemailWebm(buf)
        if (repaired === buf) return false
        const body = new ArrayBuffer(repaired.byteLength)
        new Uint8Array(body).set(repaired)
        const blobUrl = URL.createObjectURL(new Blob([body], { type: "audio/webm" }))
        if (requestRef.current?.nonce !== gen) {
          URL.revokeObjectURL(blobUrl)
          return false
        }
        revokeBlob()
        blobUrlRef.current = blobUrl
        setError(null)
        setOverrideSrc(blobUrl)
        return true
      } catch {
        return false
      }
    })()
    repairRef.current = pending
    return pending
  }, [revokeBlob])

  const playElement = useCallback(
    (el: HTMLAudioElement) => {
      void el.play().catch((err: unknown) => {
        if (isDomException(err, "NotAllowedError")) {
          console.error("[voicemail-inbox] audio.play() rejected:", err)
          setError("Browser blocked playback. Try the controls directly.")
          setPlaying(false)
          return
        }
        const mediaCode = el.error?.code
        const undecodable =
          isDomException(err, "NotSupportedError") || mediaCode === 3 || mediaCode === 4
        if (!undecodable) {
          console.error("[voicemail-inbox] audio.play() rejected:", err)
          return
        }
        void attemptRepair().then((repaired) => {
          if (repaired) return
          console.error("[voicemail-inbox] audio.play() rejected:", err)
          reportPlaybackError()
        })
      })
    },
    [attemptRepair, reportPlaybackError],
  )

  const load = useCallback(
    (params: LocalVoicemailLoadParams) => {
      nonceRef.current += 1
      repairRef.current = null
      revokeBlob()
      setOverrideSrc(null)
      setError(null)
      setPlaying(false)
      setPositionMs(0)
      setDurationMs(params.durationMs)
      const next = { ...params, nonce: nonceRef.current }
      requestRef.current = next
      setRequest(next)
    },
    [revokeBlob],
  )

  const src = overrideSrc ?? request?.url

  // Each load request re-loads the element (even for the same URL, so replays
  // start from 0) and optionally starts playback. A repaired blob URL takes
  // the same path once `overrideSrc` is set.
  useEffect(() => {
    const el = audioRef.current
    if (!el || !request || !src) return
    el.load()
    if (!request.autoplay) return
    playElement(el)
  }, [playElement, request, src])

  const stop = useCallback(() => {
    const el = audioRef.current
    if (el) {
      try {
        el.pause()
      } catch {
        /* ignore */
      }
    }
    repairRef.current = null
    revokeBlob()
    requestRef.current = null
    setOverrideSrc(null)
    setRequest(null)
    setPlaying(false)
    setPositionMs(0)
    setDurationMs(0)
    setError(null)
  }, [revokeBlob])

  const togglePlay = useCallback(() => {
    const el = audioRef.current
    if (!el) return
    if (el.paused) {
      playElement(el)
    } else {
      el.pause()
    }
  }, [playElement])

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
      src,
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
        const el = audioRef.current
        // Removing `src` on stop can surface an error event; ignore it.
        // Code 1 is MEDIA_ERR_ABORTED, which fires when a repair replaces `src`.
        if (!el?.getAttribute("src") || el.error?.code === 1) return
        const failedBlob = blobUrlRef.current != null && el.src === blobUrlRef.current
        if (failedBlob) {
          reportPlaybackError()
          return
        }
        void attemptRepair().then((repaired) => {
          if (!repaired) reportPlaybackError()
        })
      },
    }),
    [attemptRepair, reportPlaybackError, src],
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
