import { describe, expect, it } from "vitest"

import { repairVoicemailWebm } from "./repairWebm"

function bytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, "")
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

/**
 * Minimal Chrome-style recording: EBML + Segment + two Clusters, each Cluster
 * holding one SimpleBlock. `fix-webm-duration` rewrites the first Cluster to a
 * finite 2-byte size that still covers the later Cluster.
 */
function chromeLikeWebm(firstClusterSwallowsNext: boolean): Uint8Array {
  const simpleBlock = "a3 81 ff"
  const secondCluster = `1f43b675 7fff ${simpleBlock}`
  const firstCluster = firstClusterSwallowsNext
    ? `1f43b675 400c ${simpleBlock} ${secondCluster}`
    : `1f43b675 7fff ${simpleBlock} ${secondCluster}`
  const segmentPayload = firstCluster.replace(/\s+/g, "")
  const segmentSize = segmentPayload.length / 2
  return bytes(
    [
      "1a45dfa3",
      "81 00",
      "18538067",
      "40",
      segmentSize.toString(16).padStart(2, "0"),
      firstCluster,
    ].join(""),
  )
}

describe("repairVoicemailWebm", () => {
  it("leaves non-webm bytes alone", () => {
    const mp4 = bytes("000000186674797069736f6d")
    expect(repairVoicemailWebm(mp4)).toBe(mp4)
  })

  it("leaves a single finite cluster alone", () => {
    // EBML (empty-ish) + Segment + one Cluster whose payload is a single SimpleBlock.
    const clean = bytes(
      [
        "1a45dfa3", // EBML
        "81 00",
        "18538067", // Segment, size 8
        "4008",
        "1f43b675", // Cluster, size 3
        "83",
        "a3 81 ff",
      ].join(""),
    )
    expect(repairVoicemailWebm(clean)).toBe(clean)
  })

  it("restores an unknown size when the first cluster swallows the next one", () => {
    // First cluster size 0x88 (8) covers a SimpleBlock and a second Cluster.
    const broken = bytes(
      [
        "1a45dfa3",
        "81 00",
        "18538067", // Segment, size 13
        "400d",
        "1f43b675",
        "88",
        "a3 81 ff",
        "1f43b675",
        "ff",
      ].join(""),
    )
    const repaired = repairVoicemailWebm(broken)
    expect(repaired).not.toBe(broken)
    // 1-byte cluster size at the first cluster becomes "unknown" (0xFF).
    expect(repaired[6 + 4 + 2 + 4]).toBe(0xff)
    expect(repairVoicemailWebm(repaired)).toBe(repaired)
  })

  it("repairs a Chrome recording after fix-webm-duration and is idempotent", () => {
    const fixed = chromeLikeWebm(true)
    const repaired = repairVoicemailWebm(fixed)
    expect(repaired).not.toBe(fixed)
    // First cluster's 2-byte size (immediately after 1F43B675) becomes unknown: 0x7FFF.
    const clusterAt = find(repaired, [0x1f, 0x43, 0xb6, 0x75])
    expect(repaired[clusterAt + 4]).toBe(0x7f)
    expect(repaired[clusterAt + 5]).toBe(0xff)
    expect(repairVoicemailWebm(repaired)).toBe(repaired)
  })

  it("leaves an unfixed MediaRecorder WebM alone", () => {
    const raw = chromeLikeWebm(false)
    expect(repairVoicemailWebm(raw)).toBe(raw)
  })
})

function find(data: Uint8Array, needle: number[]): number {
  outer: for (let i = 0; i <= data.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (data[i + j] !== needle[j]) continue outer
    }
    return i
  }
  throw new Error("needle not found")
}
