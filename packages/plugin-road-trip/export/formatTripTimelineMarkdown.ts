import { exportH2 } from "@repo/utils"
import type { TripMap, TripSite, TripStoreNarrativeLine } from "@repo/road-trip-map"
import { mapSites, FUND_PURPOSE_LABELS, resolveSiteSettings, vanPart } from "@repo/road-trip-map"
import {
  describeBookRead,
  describeIncident,
  describePartInstalled,
  describePartRemoved,
  describePour,
} from "../trip/describeEvent"
import { clientNarrativeLines, tripNarrative, type TripNarrativeEntry } from "../trip/helpers"
import type { SiteRuntime, SkipVotes, TripLogEntry, TripState } from "../trip/state"
import { formatNarrativeBodies } from "./formatSpeechMarkdown"

export type TripTimelineInput = {
  map: TripMap
  state: TripState
  /** Chronological (oldest first). */
  log: TripLogEntry[]
  /** IANA zone for clock times. Defaults to America/Chicago, the room-export archive clock. */
  timeZone?: string
}

/** Room-export section for a trip (ADR 0219). Pure; snapshot-tested. */
export function formatTripTimelineMarkdown({
  map,
  state,
  log,
  timeZone = "America/Chicago",
}: TripTimelineInput): string {
  const clock = (at: number) =>
    new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(at)
  const departedAt = state.departedAt
  const sitesById = new Map(mapSites(map).map((site) => [site.id, site]))

  const lines: string[] = [exportH2("Road Trip Timeline"), "", "| | |", "|---|---|"]
  lines.push(`| Map | ${escapeCell(map.title)} (rev ${map.revision}) |`)

  if (departedAt !== undefined) {
    const end = state.arrivedAt ?? state.endedAt
    let arrival = end !== undefined ? clock(end) : "—"
    if (state.arrivedAt !== undefined && state.targetArrivalAt !== undefined) {
      const delta = Math.round((state.arrivedAt - state.targetArrivalAt) / 60_000)
      const offset = delta === 0 ? "on time" : `${delta > 0 ? `+${delta}` : delta} min`
      arrival += ` (target ${clock(state.targetArrivalAt)}, ${offset})`
    } else if (state.status === "stranded") {
      arrival += " (ended before arrival)"
    }
    lines.push(`| Departed / arrived | ${clock(departedAt)} / ${arrival} |`)

    const parkedMs = parkedDuration(log)
    const totalMs = (end ?? log[log.length - 1]?.at ?? departedAt) - departedAt
    lines.push(
      `| Drive / parked | ${minutes(Math.max(0, totalMs - parkedMs))} / ${minutes(parkedMs)} |`,
    )
  } else {
    lines.push("| Departed / arrived | Not departed |")
  }

  const visited = mapSites(map).filter((s) => state.sites[s.id]?.visitedAt !== undefined)
  const skipped = mapSites(map).filter((s) => state.sites[s.id]?.phase === "skipped")
  const mandatory = mapSites(map).filter(
    (s) => s.role !== "destination" && !resolveSiteSettings(map, s).optional,
  )
  lines.push(
    `| Sites | ${visited.length} of ${mapSites(map).length} visited · ${skipped.length} skipped · ${mandatory.length} mandatory |`,
  )
  const funds = log.filter((entry): entry is FundEntry => entry.kind === "fund")
  if (funds.length > 0) {
    const coins = funds.reduce((sum, f) => sum + f.collected, 0)
    const gasStops = funds.filter((f) => f.purpose === "gas").length
    const incidentCosts = funds.length - gasStops
    const extra =
      incidentCosts > 0 ? ` · ${incidentCosts} incident cost${incidentCosts === 1 ? "" : "s"}` : ""
    lines.push(
      `| Money | ${coins} coins · ${gasStops} gas stop${gasStops === 1 ? "" : "s"}${extra} |`,
    )
  }
  const incidents = log.filter((e) => e.kind === "incident" && e.step === "started").length
  if (incidents > 0) {
    const tows = log.filter((e) => e.kind === "incident" && e.step === "towed").length
    lines.push(
      `| Incidents | ${incidents}${tows > 0 ? ` · ${tows} tow${tows === 1 ? "" : "s"}` : ""} |`,
    )
  }

  lines.push("", "### Timeline", "", "| Time | T+ | Mile | Event |", "|---|---|---|---|")
  for (let i = 0; i < log.length; i++) {
    const entry = log[i]!
    // A fill right after its fund step is folded into the fund row.
    const fill = entry.kind === "fund" ? log[i + 1] : undefined
    const filled = fill?.kind === "fuel" && fill.level === "filled" ? fill.gallons : undefined
    if (filled !== undefined) i++
    const event = entry.kind === "fund" ? describeFund(entry, filled) : describe(entry, sitesById)
    if (!event) continue
    const tPlus = departedAt !== undefined ? elapsed(entry.at - departedAt) : "—"
    lines.push(
      `| ${clock(entry.at)} | ${tPlus} | ${entry.mile.toFixed(1)} | ${escapeCell(event)} |`,
    )
  }

  const travelers = travelerRows(funds, log)
  if (travelers.length > 0) {
    lines.push("", "### Travelers", "", "| Listener | Coins paid | Parts |", "|---|---|---|")
    for (const traveler of travelers) {
      const parts = traveler.parts.length > 0 ? traveler.parts.join(", ") : "—"
      lines.push(`| ${escapeCell(traveler.name)} | ${traveler.amount} | ${escapeCell(parts)} |`)
    }
  }

  if (visited.length > 0) {
    const narrative = new Map<string, TripNarrativeEntry[]>()
    for (const entry of tripNarrative(map, state.sites)) {
      narrative.set(entry.siteId, [...(narrative.get(entry.siteId) ?? []), entry])
    }
    const byVisit = [...visited].sort(
      (a, b) => state.sites[a.id]!.visitedAt! - state.sites[b.id]!.visitedAt!,
    )
    lines.push("", "### Trip summary")
    for (const site of byVisit) {
      const image = site.imageUrl ? ` ([image](${site.imageUrl}))` : ""
      const at = clock(state.sites[site.id]!.visitedAt!)
      lines.push("", `**${site.icon} ${site.name}** · ${at} — ${site.description}${image}`)
      const runtime = state.sites[site.id]
      for (const entry of narrative.get(site.id) ?? []) {
        const body = formatNarrativeBodies(summaryLines(entry, runtime, map.characters), clock)
        if (body) lines.push("", body)
      }
    }
  }

  return lines.join("\n")
}

/**
 * Prefer stored lines (with fire times) even when nobody spoke. Fall back to a
 * spoken-line recovery from the recap, then plain paragraphs (ADR 0273).
 */
function summaryLines(
  entry: TripNarrativeEntry,
  runtime: SiteRuntime | undefined,
  characters: TripMap["characters"],
): TripStoreNarrativeLine[] {
  const stored =
    entry.moment === "visit"
      ? runtime?.arrivalLines
      : entry.moment === "elapsed"
        ? runtime?.elapsedLines
        : runtime?.departLines
  if (stored && stored.length > 0) return stored
  return (
    clientNarrativeLines(undefined, entry.body, characters) ??
    entry.body
      .split(/\n\n/)
      .map((text) => text.trim())
      .filter(Boolean)
      .map((text) => ({ text }))
  )
}

function describe(entry: TripLogEntry, sites: Map<string, TripSite>): string | null {
  switch (entry.kind) {
    case "departed":
      return "🚐 Departed"
    case "site": {
      const icon = sites.get(entry.siteId)?.icon ?? "📍"
      if (entry.phase === "stopped")
        return `${icon} ${entry.name}: stopped${voteNote(entry.votes, entry.defaulted, "stop")}`
      if (entry.phase === "skipped")
        return `${icon} ${entry.name}: skipped${voteNote(entry.votes, entry.defaulted, "skip")}`
      if (entry.phase === "bypassed") return `${icon} ${entry.name}: off the route`
      return null
    }
    case "layer":
      return entry.phase === "unlocked" ? `🗺️ ${entry.name} unlocked` : `🗺️ ${entry.name} closed`
    case "junction":
      if (entry.phase === "taken") return `🛣️ Turned onto ${entry.name}`
      if (entry.phase === "rejoined") return `🛣️ ${entry.name} rejoined the road`
      if (entry.phase === "take" || entry.phase === "stay") {
        const tally = entry.votes ? ` (${entry.votes[0]}–${entry.votes[1]})` : ""
        const defaulted = entry.defaulted ? ", by default" : ""
        return `🛣️ ${entry.name}: ${entry.phase === "take" ? "take it" : "stay"}${tally}${defaulted}`
      }
      return null
    case "choice": {
      const defaulted = entry.defaulted ? " (by default)" : ""
      return `🗳️ ${entry.question} ${entry.label}${defaulted}`
    }
    case "pause":
      return entry.reason === "admin" ? "⏸ Paused by the host" : "⏸ Paused: no game session"
    case "resume":
      return "▶️ Back on the road"
    case "arrived":
      return "🏁 Arrived"
    case "late":
      return "🏁 Arrived late"
    case "stranded":
      return "🛑 Trip ended before arrival"
    case "ended":
      return "🏁 Trip ended"
    case "fuel":
      if (entry.level === "low") return `⛽ Low fuel (${entry.gallons.toFixed(1)} gal)`
      if (entry.level === "empty") return "⛽ Ran out of gas"
      if (entry.level === "poured") return describePour(entry)
      return `⛽ Filled ${entry.gallons.toFixed(1)} gal`
    case "fund":
      return describeFund(entry, undefined)
    case "incident":
      return describeIncident(entry)
    case "part-installed":
      return describePartInstalled(entry)
    case "part-removed":
      return describePartRemoved(entry)
    case "book-read":
      return describeBookRead(entry)
    case "challenge": {
      if (entry.eventId) {
        // An event's own line already says it began (ADR 0295).
        const event = `${entry.icon ?? "🧩"} ${entry.name ?? "Event"}`
        if (entry.phase === "opened") return null
        if (entry.phase === "expired") return `${event}: time ran out`
        if (entry.phase === "abandoned") return `${event}: released by the host`
        return entry.via === "host" ? `${event}: marked solved by the host` : `${event}: solved`
      }
      const site = entry.siteId ? sites.get(entry.siteId)?.name : undefined
      const where = site ? ` at ${site}` : ""
      if (entry.phase === "opened") return `🧩 Challenge opened${where}`
      if (entry.phase === "expired") return `🧩 Time ran out on the challenge${where}`
      if (entry.phase === "abandoned") return `🧩 Host released the challenge${where}`
      if (entry.via === "host" || entry.by === "host") return `🧩 Challenge marked solved${where}`
      return `🧩 Challenge solved${where}`
    }
    case "enqueue":
      return `🎵 Queued ${entry.title} — ${entry.artist}`
  }
}

type FundEntry = Extract<TripLogEntry, { kind: "fund" }>

const FUND_ICONS: Record<FundEntry["purpose"], string> = {
  gas: "⛽",
  roadside: "🧰",
  tow: "🚚",
  repair: "🔧",
  delivery: "⛽",
}

function describeFund(entry: FundEntry, filled: number | undefined): string {
  const icon = FUND_ICONS[entry.purpose]
  const label = FUND_PURPOSE_LABELS[entry.purpose]
  const name =
    entry.purpose === "gas" || entry.name.toLowerCase() === label.toLowerCase()
      ? entry.purpose === "gas"
        ? entry.name
        : label
      : `${label} (${entry.name})`
  if (entry.waived) return `${icon} ${name}: waived by the host`
  const coins =
    entry.collected < entry.cost
      ? `${entry.collected} of ${entry.cost} coins`
      : `${entry.collected} coins`
  const from =
    entry.payers > 0 ? ` from ${entry.payers} traveler${entry.payers === 1 ? "" : "s"}` : ""
  const fill = filled !== undefined ? `, filled ${filled.toFixed(1)} gal` : ""
  const short =
    entry.collected < entry.cost
      ? entry.purpose === "gas"
        ? " (short; filled anyway)"
        : " (short; done anyway)"
      : ""
  return `${icon} ${name}: ${coins}${from}${fill}${short}`
}

/** Coins each traveler paid across every fund step and the parts they installed, biggest spender first. */
function travelerRows(
  funds: FundEntry[],
  log: TripLogEntry[],
): { name: string; amount: number; parts: string[] }[] {
  const rows = new Map<string, { name: string; amount: number; parts: string[] }>()
  const row = (userId: string, name: string) => {
    const entry = rows.get(userId) ?? { name, amount: 0, parts: [] }
    entry.name = name
    rows.set(userId, entry)
    return entry
  }
  for (const fund of funds) {
    for (const payment of fund.paid ?? [])
      row(payment.userId, payment.name).amount += payment.amount
  }
  for (const entry of log) {
    if (entry.kind !== "part-installed") continue
    if (entry.userId === "story") continue
    row(entry.userId, entry.name).parts.push(vanPart(entry.partId)?.name ?? entry.partId)
  }
  return Array.from(rows.values()).sort(
    (a, b) => b.amount - a.amount || a.name.localeCompare(b.name),
  )
}

function voteNote(
  votes: SkipVotes | undefined,
  defaulted: boolean | undefined,
  outcome: "stop" | "skip",
): string {
  const total = votes ? votes.stop + votes.skip : 0
  if (!votes || total === 0) return defaulted ? " (no votes, default)" : ""
  if (votes.stop === votes.skip) return ` (tie ${votes.stop}–${votes.skip}, default)`
  const [won, lost] = outcome === "stop" ? [votes.stop, votes.skip] : [votes.skip, votes.stop]
  return ` (${won}–${lost})`
}

function parkedDuration(log: TripLogEntry[]): number {
  let total = 0
  let parkedAt: number | null = null
  for (const entry of log) {
    if (entry.kind === "site" && entry.phase === "stopped") parkedAt = entry.at
    if (entry.kind === "site" && entry.phase === "departed" && parkedAt !== null) {
      total += entry.at - parkedAt
      parkedAt = null
    }
  }
  return total
}

function minutes(ms: number): string {
  return `${Math.round(ms / 60_000)} min`
}

function elapsed(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60_000))
  const hours = Math.floor(totalMinutes / 60)
  return `${hours}:${String(totalMinutes % 60).padStart(2, "0")}`
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ")
}
