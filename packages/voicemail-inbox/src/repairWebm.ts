/**
 * Chrome's MediaRecorder writes each WebM Cluster with an unknown size, and
 * `fix-webm-duration` then gives the first Cluster a finite size that still
 * runs through the later clusters. Safari rejects that file (`MEDIA_ERR_DECODE`,
 * and `audio.play()` rejects). Putting the swallowed Cluster's size back to
 * unknown — the same width, so nothing else shifts — makes Safari play it and
 * keeps the Duration element the fixer inserted.
 *
 * iPhone recordings are AAC in MP4 and never take this path.
 */

const EBML_ID = [0x1a, 0x45, 0xdf, 0xa3] as const
const SEGMENT_ID = [0x18, 0x53, 0x80, 0x67] as const
const CLUSTER_ID = [0x1f, 0x43, 0xb6, 0x75] as const

function vintLength(first: number): number {
  let length = 1
  let mask = 0x80
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1
    length += 1
  }
  if (length > 8) {
    throw new Error("bad ebml vint")
  }
  return length
}

/** Bits of the first size byte that belong to the value, not the width marker. */
function dataMask(length: number): number {
  return (1 << (8 - length)) - 1
}

function isUnknownSize(data: Uint8Array, offset: number, length: number): boolean {
  const mask = dataMask(length)
  if ((data[offset]! & mask) !== mask) return false
  for (let i = 1; i < length; i += 1) {
    if (data[offset + i] !== 0xff) return false
  }
  return true
}

function readSize(data: Uint8Array, offset: number, length: number): number {
  let value = data[offset]! & dataMask(length)
  for (let i = 1; i < length; i += 1) {
    value = value * 256 + data[offset + i]!
  }
  return value
}

function writeUnknownSize(data: Uint8Array, offset: number, length: number): void {
  data[offset] = (1 << (8 - length)) | dataMask(length)
  for (let i = 1; i < length; i += 1) {
    data[offset + i] = 0xff
  }
}

function idEquals(data: Uint8Array, offset: number, id: readonly number[]): boolean {
  if (offset + id.length > data.length) return false
  for (let i = 0; i < id.length; i += 1) {
    if (data[offset + i] !== id[i]) return false
  }
  return true
}

interface Header {
  idLength: number
  sizeOffset: number
  sizeLength: number
  unknown: boolean
  /** End offset of the payload. Null when the size is unknown (rest of parent). */
  payloadEnd: number | null
  payloadStart: number
}

function readHeader(data: Uint8Array, offset: number, parentEnd: number): Header | null {
  if (offset >= parentEnd) return null
  const idLength = vintLength(data[offset]!)
  const sizeOffset = offset + idLength
  if (sizeOffset >= parentEnd) return null
  const sizeLength = vintLength(data[sizeOffset]!)
  const payloadStart = sizeOffset + sizeLength
  if (payloadStart > parentEnd) return null
  if (isUnknownSize(data, sizeOffset, sizeLength)) {
    return { idLength, sizeOffset, sizeLength, unknown: true, payloadEnd: null, payloadStart }
  }
  const size = readSize(data, sizeOffset, sizeLength)
  const payloadEnd = payloadStart + size
  if (payloadEnd > parentEnd) return null
  return { idLength, sizeOffset, sizeLength, unknown: false, payloadEnd, payloadStart }
}

/**
 * True when a finite Cluster's declared payload contains another Cluster element.
 * That is the broken layout: the size covers the following clusters instead of
 * stopping at the first one.
 */
function containsNestedCluster(data: Uint8Array, start: number, end: number): boolean {
  let offset = start
  while (offset + 2 <= end) {
    const header = readHeader(data, offset, end)
    if (!header) return false
    if (idEquals(data, offset, CLUSTER_ID)) return true
    if (header.payloadEnd == null) return false
    offset = header.payloadEnd
  }
  return false
}

/**
 * Return `input` unchanged when it is not a broken WebM. Otherwise return a
 * copy whose swallowed Cluster sizes are unknown again.
 */
export function repairVoicemailWebm(input: Uint8Array): Uint8Array {
  if (!idEquals(input, 0, EBML_ID)) return input

  const patches: Array<{ offset: number; length: number }> = []

  const visit = (start: number, end: number, descendSegments: boolean) => {
    let offset = start
    while (offset + 2 <= end) {
      const header = readHeader(input, offset, end)
      if (!header) return
      const isSegment = idEquals(input, offset, SEGMENT_ID)
      const isCluster = idEquals(input, offset, CLUSTER_ID)
      if (
        isCluster &&
        header.payloadEnd != null &&
        containsNestedCluster(input, header.payloadStart, header.payloadEnd)
      ) {
        patches.push({ offset: header.sizeOffset, length: header.sizeLength })
      } else if (descendSegments && isSegment && header.payloadEnd != null) {
        visit(header.payloadStart, header.payloadEnd, false)
      }
      if (header.payloadEnd == null) return
      offset = header.payloadEnd
    }
  }

  try {
    visit(0, input.byteLength, true)
  } catch {
    return input
  }

  if (patches.length === 0) return input
  const out = input.slice()
  for (const patch of patches) {
    writeUnknownSize(out, patch.offset, patch.length)
  }
  return out
}
