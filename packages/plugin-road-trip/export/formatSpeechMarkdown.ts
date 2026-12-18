import type { TripStoreNarrativeLine } from "@repo/road-trip-map"

/**
 * Trip-summary prose for the room export (ADR 0272 / 0273).
 * Narrator lines stay paragraphs. A spoken line is a blockquote: optional
 * portrait image, the name in bold, then the line. That quote is the fallback
 * when nothing turns it into a speech bubble. When a line has `at`, `clock`
 * prints the fire time beside the name or before the narrator prose.
 */
export function formatNarrativeBodies(
  lines: readonly TripStoreNarrativeLine[],
  clock?: (at: number) => string,
): string {
  return lines
    .map((line) => {
      const stamped = clock && line.at !== undefined ? clock(line.at) : undefined
      if (line.speaker) return speechQuote(line, stamped)
      const text = line.text.trim()
      if (!text) return ""
      return stamped ? `*${stamped}* ${text}` : text
    })
    .filter(Boolean)
    .join("\n\n")
}

function speechQuote(line: TripStoreNarrativeLine, stamped?: string): string {
  const speaker = line.speaker!
  const name = escapeStrong(speaker.name.trim())
  const chunks: string[] = []
  const portrait = httpsUrl(speaker.imageUrl)
  if (portrait) {
    chunks.push(`![${escapeAlt(speaker.name)}](${escapeDestination(portrait)})`, "")
  }
  const icon = portrait ? undefined : portraitIcon(speaker.icon)
  const nameLine = icon ? `${icon} **${name}**` : `**${name}**`
  chunks.push(stamped ? `${nameLine} *${stamped}*` : nameLine, "", line.text.trim())
  return quote(chunks.join("\n"))
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n")
}

function httpsUrl(url: string | undefined): string | undefined {
  if (!url || !/^https:\/\//i.test(url)) return undefined
  return url
}

/** An emoji portrait. A long or markdown-significant string stays off the name line. */
function portraitIcon(icon: string | undefined): string | undefined {
  const trimmed = icon?.trim()
  if (!trimmed || [...trimmed].length > 16) return undefined
  if (/[\n*[\]\\]/.test(trimmed)) return undefined
  return trimmed
}

function escapeStrong(name: string): string {
  return name.replace(/\\/g, "\\\\").replace(/\*/g, "\\*")
}

function escapeAlt(name: string): string {
  return name.replace(/[\[\]]/g, "")
}

function escapeDestination(url: string): string {
  return url.replace(/[()]/g, (ch) => (ch === "(" ? "%28" : "%29")).replace(/\s/g, "%20")
}
