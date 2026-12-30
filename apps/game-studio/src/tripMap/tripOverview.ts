import {
  FUND_PURPOSE_LABELS,
  chargeWaivable,
  mapEvents,
  mapSites,
  VAN_PARTS,
  USER_EFFECT_CATALOG,
  userEffectStacks,
  compareBeatAt,
  describeCondition,
  describeTripFlow,
  splitConditionalName,
  eventTrigger,
  lintTripMap,
  MAIN_ROUTE_ID,
  roadTripItemId,
  routeMiles,
  siteRoute,
  tripKeyItemDefinitionId,
  tripMapItemShortId,
  type StoryBeat,
  type ChallengeResult,
  type StoryBeatAt,
  type TripCharacter,
  type TripEvent,
  type TripFlowOutline,
  type TripMap,
  type TripMapIssue,
  type TripOutcome,
  type TripSite,
} from "@repo/road-trip-map"
import { DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT } from "@repo/types"
import { downloadText } from "./downloadText"
import { trackLayout, type TrackRow } from "./branchesDraft"
import { boardEntriesForLane, rejoinMileForRow, segmentHeightPx } from "./tripBoardModel"
import {
  eventArrivalEstimates,
  projectFuel,
  siteArrivalEstimates,
  type FuelProjection,
} from "./tripMapDraft"

export type OverviewItemInfo = {
  name: string
  icon?: string
  description?: string
  coinValue?: number
  note?: string
}

type ItemDirectory = Map<string, OverviewItemInfo>

function buildItemDirectory(
  map: TripMap,
  offerNames: ReadonlyMap<string, string | OverviewItemInfo>,
): ItemDirectory {
  const dir: ItemDirectory = new Map()
  for (const [id, value] of offerNames) {
    dir.set(id, typeof value === "string" ? { name: value } : value)
  }
  for (const key of map.keyItems ?? []) {
    const id = tripKeyItemDefinitionId(key.id)
    if (!dir.has(id)) {
      dir.set(id, {
        name: key.name,
        icon: key.icon,
        ...(key.description ? { description: key.description } : {}),
        coinValue: key.coinValue,
        note: "Key item stored in the van.",
      })
    }
  }
  for (const item of map.maps ?? []) {
    const id = roadTripItemId(tripMapItemShortId(item.id))
    if (!dir.has(id)) {
      dir.set(id, {
        name: item.name,
        icon: item.icon,
        ...(item.description ? { description: item.description } : {}),
        coinValue: item.coinValue,
        note: "Using this map unlocks its linked layers.",
      })
    }
  }
  return dir
}

function renderItemChip(id: string, dir: ItemDirectory, fallbackLabel?: string): string {
  const info = dir.get(id)
  const label = info?.name ?? fallbackLabel ?? id
  return `<button type="button" class="item-chip" data-item-id="${esc(id)}">${esc(label)}</button>`
}

function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c")
}

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function round1(value: number): string {
  return (Math.round(value * 10) / 10).toString()
}

function formatArrivalMinutes(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000))
  if (totalMin < 60) return `~+${totalMin} min`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return `~+${totalMin} min (${h}h ${m}m)`
}

function isHttpsUrl(url: string | undefined): url is string {
  return typeof url === "string" && /^https:\/\//i.test(url)
}

function routeDisplayName(map: TripMap, routeId: string): string {
  if (routeId === MAIN_ROUTE_ID) return "Main road"
  const route = map.routes?.find((r) => r.id === routeId)
  return route ? `${route.icon ? `${route.icon} ` : ""}${route.name}` : routeId
}

function routeProseName(outline: TripFlowOutline, id: string): string {
  return id === MAIN_ROUTE_ID ? "the main road" : (outline.routes.find((r) => r.id === id)?.name ?? id)
}

function layerDisplayName(map: TripMap, layerId: string): string {
  const layer = map.layers?.find((l) => l.id === layerId)
  return layer ? `${layer.icon} ${layer.name}` : layerId
}

function keyDisplayName(map: TripMap, keyId: string): string {
  return map.keyItems?.find((k) => k.id === keyId)?.name ?? keyId
}

function siteDisplayName(map: TripMap, siteId: string): string {
  const site = mapSites(map).find((s) => s.id === siteId)
  return site ? `${site.icon} ${site.name}` : siteId
}

function pollOptionDisplay(map: TripMap, pollId: string, optionId: string): string {
  const beats = map.stops.flatMap((stop): readonly StoryBeat[] => stop.beats ?? [])
  for (const beat of beats) {
    for (const outcome of beat.outcomes ?? []) {
      if (outcome.kind !== "poll" || outcome.id !== pollId) continue
      const option = outcome.options.find((entry) => entry.id === optionId)
      if (option) return `"${option.label}"`
    }
  }
  return `${pollId}=${optionId}`
}

/** A line and outcomes nested under a poll answer or a challenge result (ADR 0295). */
function resultHtml(
  map: TripMap,
  label: string,
  result: Pick<ChallengeResult, "narrative" | "outcomes"> | undefined,
  dir: ItemDirectory,
): string {
  if (!result?.narrative && !result?.outcomes?.length) return ""
  const narrative = result.narrative ? `<div class="prose">"${esc(result.narrative)}"</div>` : ""
  const outcomes = result.outcomes?.length
    ? `<ul>${result.outcomes.map((o) => `<li>${describeOutcomeHtml(map, o, dir)}</li>`).join("")}</ul>`
    : ""
  return `<li><strong>${esc(label)}</strong>${narrative}${outcomes}</li>`
}

function listHtml(items: readonly string[]): string {
  const body = items.filter(Boolean).join("")
  return body ? `<ul>${body}</ul>` : ""
}

/** "(tow 300 coins, wait 2 min)", or nothing when every value is the default. */
function bitsHtml(bits: readonly (string | null)[]): string {
  const known = bits.filter((bit) => bit !== null)
  return known.length > 0 ? ` (${esc(known.join(", "))})` : ""
}

function describeOutcomeHtml(
  map: TripMap,
  outcome: TripOutcome,
  dir: ItemDirectory,
): string {
  const keyName = (id: string) => keyDisplayName(map, id)
  let body: string
  switch (outcome.kind) {
    case "unlock":
      body = `<span class="outcome-pill outcome-layer">Unlock layer ${esc(layerDisplayName(map, outcome.layer))}</span>`
      break
    case "lock":
      body = `<span class="outcome-pill outcome-layer">Lock layer ${esc(layerDisplayName(map, outcome.layer))}</span>`
      break
    case "divert":
      body = `<span class="outcome-pill outcome-divert">Divert to ${esc(routeDisplayName(map, outcome.route))}</span>`
      break
    case "give-key": {
      const chip = renderItemChip(tripKeyItemDefinitionId(outcome.key), dir, keyDisplayName(map, outcome.key))
      body = `Give key item ${chip}${outcome.narrative ? ` — "${esc(outcome.narrative)}"` : ""}`
      break
    }
    case "take-key": {
      const chip = renderItemChip(tripKeyItemDefinitionId(outcome.key), dir, keyDisplayName(map, outcome.key))
      body = `Take key item ${chip}`
      break
    }
    case "give-item": {
      const qty = (outcome.qty ?? 1) > 1 ? `${outcome.qty}× ` : ""
      const recipient = outcome.to === "everyone" ? "everyone online" : "one random traveler"
      if (outcome.physicalMedia) {
        const pm = outcome.physicalMedia
        const cond = pm.condition ? ` (${pm.condition})` : ""
        if (pm.mode === "pick") {
          const what = `${pm.pick.title}${pm.pick.artist ? ` — ${pm.pick.artist}` : ""}${cond}`
          body = `Give ${esc(qty)}💿 ${esc(what)} to ${esc(recipient)}`
        } else {
          const formats = pm.library.formats?.length ? pm.library.formats.join("/") : "any format"
          const genres = pm.library.genres?.length ? ` (${pm.library.genres.join(", ")})` : ""
          const spread =
            outcome.to === "everyone" && pm.distinct ? " (distinct per person)" : ""
          body = `Give ${esc(qty)}random library record [${esc(formats)}${esc(genres)}]${esc(cond)} to ${esc(recipient)}${esc(spread)}`
        }
      } else {
        const chip = renderItemChip(outcome.item ?? "", dir)
        body = `Give ${esc(qty)}${chip} to ${esc(recipient)}`
      }
      break
    }
    case "give-coin": {
      const recipient = outcome.to === "everyone" ? "everyone online" : "one random traveler"
      const what = `${outcome.amount} coin${outcome.amount === 1 ? "" : "s"}`
      body = `<span class="outcome-pill">🪙 Give ${esc(what)} to ${esc(recipient)}</span>`
      break
    }
    case "adjust-price": {
      const label =
        outcome.percent === -100
          ? "Free"
          : outcome.percent < 0
            ? `${Math.abs(outcome.percent)}% off`
            : `${outcome.percent}% more`
      body = `<span class="outcome-pill">🏷️ ${esc(label)} at the shop</span>`
      break
    }
    case "apply-effect": {
      const recipient = outcome.to === "everyone" ? "everyone online" : "one random traveler"
      const info = USER_EFFECT_CATALOG[outcome.effect]
      const stacks = userEffectStacks(outcome)
      const label = `${info.icon} ${info.label}${info.maxStacks > 1 ? ` ×${stacks}` : ""}`
      body = `<span class="outcome-pill">${esc(label)} (${outcome.minutes} min)</span> to ${esc(recipient)}`
      break
    }
    case "van-effect": {
      const mins = `${outcome.minutes} min`
      const named = outcome.label ? `${outcome.label}: ` : ""
      let label: string
      switch (outcome.effect) {
        case "speed":
          label = `${named}Speed ×${outcome.factor} (${mins})`
          break
        case "economy":
          label = `${named}Fuel ×${outcome.factor} (${mins})`
          break
        case "loan-part": {
          const part = VAN_PARTS.find((p) => roadTripItemId(p.shortId) === outcome.part)
          label = `${named}Loan of ${part ? `${part.emoji} ${part.name}` : (outcome.part ?? "a part")} (${mins})`
          break
        }
        case "waive-fee":
          label = `${named}Fees waived (${mins})`
          break
      }
      body = `<span class="outcome-pill">${esc(label)}</span>`
      break
    }
    case "install-part":
    case "remove-part": {
      const chip = renderItemChip(outcome.part, dir)
      const verb = outcome.kind === "install-part" ? "Install" : "Remove"
      const credit = outcome.by ? ` (${esc(outcome.by)})` : ""
      body = `<span class="outcome-pill">${verb} ${chip}${credit}</span>`
      break
    }
    case "poll": {
      const options = outcome.options.map((option) => option.label).join(" / ")
      const results = outcome.options.map((option) =>
        resultHtml(
          map,
          `${option.label}${option.id === outcome.default ? " (default)" : ""}`,
          option,
          dir,
        ),
      )
      body = `<span class="outcome-pill">Open poll (${outcome.minutes} min): ${esc(outcome.question)} — ${esc(options)}</span>${listHtml(results)}`
      break
    }
    case "reveal":
      body = `<span class="outcome-pill">Reveal stop ${esc(siteDisplayName(map, outcome.site))}</span>`
      break
    case "depart":
      body = `<span class="outcome-pill">Leave now</span>`
      break
    case "challenge": {
      const prompt = outcome.prompt ? ` — ${esc(outcome.prompt)}` : ""
      const answers = (outcome.resolutions ?? []).flatMap((r) => r.acceptedAnswers ?? [])
      const gear = (outcome.gear ?? []).map((id) => renderItemChip(roadTripItemId(id), dir))
      const details = [
        outcome.pace !== undefined
          ? `<li>The van crawls at ${Math.round(outcome.pace * 100)}% of its speed</li>`
          : "",
        answers.length > 0 ? `<li>Answers: ${esc(answers.join(" / "))}</li>` : "",
        gear.length > 0 ? `<li>Items that help: ${gear.join(", ")}</li>` : "",
        outcome.holdUntilMinutes !== undefined
          ? `<li>Time limit: ${esc(round1(outcome.holdUntilMinutes))} min</li>`
          : "",
        resultHtml(map, "When it's solved", outcome.onSolve, dir),
        resultHtml(map, "If time runs out", outcome.onExpire, dir),
      ]
      body = `<span class="outcome-pill">Challenge ${esc(outcome.id)}${prompt}</span>${listHtml(details)}`
      break
    }
    case "charge": {
      const cost = outcome.baseCost !== undefined ? `${outcome.baseCost} coins` : "default cost"
      const provider = outcome.provider ? ` to ${outcome.provider}` : ""
      const waivable = chargeWaivable(outcome) ? "" : ", an AAA card can't cover it"
      body = `<span class="outcome-pill">Room pays (${esc(FUND_PURPOSE_LABELS[outcome.purpose])}): ${esc(cost + provider + waivable)}</span>`
      break
    }
    case "wait": {
      const note = outcome.status ?? outcome.label
      body = `<span class="outcome-pill">Wait ${esc(round1(outcome.minutes))} min${note ? ` — ${esc(note)}` : ""}</span>`
      break
    }
    case "tow":
      body = `<span class="outcome-pill">Tow to the next Mechanic${bitsHtml([
        outcome.towCost !== undefined ? `tow ${outcome.towCost} coins` : null,
        outcome.towWaitMinutes !== undefined ? `wait ${round1(outcome.towWaitMinutes)} min` : null,
        outcome.repairCost !== undefined ? `repair ${outcome.repairCost} coins` : null,
        outcome.repairMinutes !== undefined ? `repair ${round1(outcome.repairMinutes)} min` : null,
      ])}</span>`
      break
    case "refuel":
      body = `<span class="outcome-pill">Fuel truck${bitsHtml([
        outcome.fee !== undefined ? `fee ${outcome.fee} coins` : null,
        outcome.pricePerGallon !== undefined ? `${outcome.pricePerGallon} coins/gal` : null,
        outcome.waitMinutes !== undefined ? `wait ${round1(outcome.waitMinutes)} min` : null,
        outcome.status ? `status: ${outcome.status}` : null,
      ])}</span>`
      break
    case "enqueue":
      body = `<span class="outcome-pill">Queue ${esc(outcome.track.title)} — ${esc(outcome.track.artist)} (${outcome.at})</span>`
      break
  }
  if (outcome.when) {
    return `${conditionChip(describeCondition(outcome.when, keyName, (pollId, optionId) => pollOptionDisplay(map, pollId, optionId)))} ${body}`
  }
  return body
}

/** A key-item or poll condition: "🔑 if van has Ticket Stub" / "🗳️ if voted …". */
function conditionChip(described: string, prefix = "if"): string {
  const chose = described.startsWith("voted ") || described.startsWith("did not vote ")
  const emoji = chose ? "🗳️" : "🔑"
  const title = chose
    ? "Checked against a story-poll winner on this stop"
    : "Checked against the van's key items"
  return `<span class="cond-chip" title="${esc(title)}">${emoji} ${esc(prefix)} ${esc(described)}</span>`
}

/** Flow-outline source names, with any "(if …)" condition drawn as a key pill. */
function sourcesHtml(names: readonly string[], empty: string): string {
  if (names.length === 0) return esc(empty)
  return names
    .map((text) => {
      const { name, condition } = splitConditionalName(text)
      return condition ? `${esc(name)} ${conditionChip(condition)}` : esc(name)
    })
    .join(", ")
}

/** Badge classes: layer badges purple, key-item gates amber. */
function badgeSpan(label: string): string {
  const kind = label.startsWith("Layer:") ? " badge-layer" : label.startsWith("🔑") ? " badge-key" : ""
  return `<span class="badge${kind}">${esc(label)}</span>`
}

type BeatMode = "site" | "event"

function beatAtChip(at: StoryBeatAt, mode: BeatMode): string {
  if (at === "arrival") {
    return `<span class="beat-at beat-at-start">${mode === "site" ? "Arrival" : "Start"}</span>`
  }
  if (at === "departure") {
    return `<span class="beat-at beat-at-end">${mode === "site" ? "Departure" : "Cleared"}</span>`
  }
  return `<span class="beat-at beat-at-timed">+${esc(round1(at))} min</span>`
}

const DEFAULT_BEAT_VARIANT: Record<BeatMode, string> = { site: "site", event: "info" }

/**
 * A resolved speaker is a portrait bubble (ADR 0254): image, else the icon,
 * then the name and the line. An unknown id stays narrator prose, and a
 * variant on a spoken line is ignored the same way chat ignores it.
 */
function renderBeatNarrative(narrative: string | undefined, speaker: TripCharacter | undefined): string {
  if (!narrative) return ""
  if (!speaker) return `<p class="prose beat-line">${esc(narrative)}</p>`
  const portrait = isHttpsUrl(speaker.imageUrl)
    ? `<img src="${esc(speaker.imageUrl)}" alt="" />`
    : esc(speaker.icon)
  return `<div class="speech"><div class="speech-portrait" aria-hidden="true">${portrait}</div><div class="speech-body"><p class="speech-name">${esc(speaker.name)}</p><p class="speech-bubble">${esc(narrative)}</p></div></div>`
}

/**
 * Story beats (ADR 0245) as a chronological timeline: when each fires, its
 * condition, its chat line (a speech bubble when a character speaks), and its outcomes.
 */
function renderStoryBeats(
  map: TripMap,
  beats: readonly StoryBeat[] | undefined,
  mode: BeatMode,
  dir: ItemDirectory,
): string {
  if (!beats || beats.length === 0) return ""
  const keyName = (id: string) => keyDisplayName(map, id)
  const pollName = (pollId: string, optionId: string) => pollOptionDisplay(map, pollId, optionId)
  const ordered = beats
    .map((beat, index) => ({ beat, index }))
    .sort((a, b) => compareBeatAt(a.beat.at, b.beat.at) || a.index - b.index)
    .map(({ beat }) => beat)
  const items = ordered
    .map((beat) => {
      const speaker = beat.speaker ? map.characters?.find((character) => character.id === beat.speaker) : undefined
      const head = [
        beatAtChip(beat.at, mode),
        beat.when ? conditionChip(describeCondition(beat.when, keyName, pollName), "only if") : "",
        beat.whenAt === "now"
          ? `<span class="cond-chip" title="Checked when this minute arrives">now</span>`
          : "",
        beat.narrative && !speaker && beat.narrativeVariant && beat.narrativeVariant !== DEFAULT_BEAT_VARIANT[mode]
          ? `<span class="beat-variant">${esc(beat.narrativeVariant)}</span>`
          : "",
      ]
        .filter(Boolean)
        .join(" ")
      const text = renderBeatNarrative(beat.narrative, speaker)
      const outcomes =
        beat.outcomes && beat.outcomes.length > 0
          ? `<ul class="beat-outcomes">${beat.outcomes.map((o) => `<li>${describeOutcomeHtml(map, o, dir)}</li>`).join("")}</ul>`
          : ""
      const empty = !text && !outcomes ? `<p class="muted beat-line">Nothing yet.</p>` : ""
      return `<li class="beat"><div class="beat-head">${head}</div>${text}${outcomes}${empty}</li>`
    })
    .join("")
  const timed = ordered.some((b) => typeof b.at === "number")
  const note = timed
    ? `<p class="muted beat-note">Timed beats fire only ${mode === "site" ? "while the van is parked here; leaving early skips them" : "while the event is running; clearing it early skips them"}.</p>`
    : ""
  return `<div class="sub"><h5>Story</h5><ol class="beat-timeline">${items}</ol>${note}</div>`
}

/**
 * When an event fires, what can stop it (ADR 0228, 0248): its mile or the
 * empty tank, its layer, and its key-item gate.
 */
function renderEventTrigger(map: TripMap, event: TripEvent): string {
  const keyName = (id: string) => keyDisplayName(map, id)
  const lines: string[] = []
  if (eventTrigger(event) === "fuel") {
    const fuelEvents = mapEvents(map).filter((e) => eventTrigger(e) === "fuel")
    const order = fuelEvents.findIndex((e) => e.id === event.id)
    const chain =
      fuelEvents.length > 1
        ? ` Tried ${order + 1} of ${fuelEvents.length}: the first out-of-fuel event whose condition holds runs.`
        : ""
    lines.push(`<div><strong>⛽ When the tank runs dry.</strong>${esc(chain)}</div>`)
  } else {
    lines.push(
      `<div><strong>📍 At mile ${esc(round1(event.mile ?? 0))}</strong> on ${esc(routeDisplayName(map, siteRoute(event)))}.</div>`,
    )
  }
  if (event.layer) {
    lines.push(
      `<div><span class="badge badge-layer">${esc(layerDisplayName(map, event.layer))}</span> Inert until this layer unlocks.</div>`,
    )
  }
  if (event.when) {
    const otherwise =
      eventTrigger(event) === "fuel"
        ? "Otherwise the next out-of-fuel event (or the built-in Out of Gas) runs instead."
        : "Otherwise it is skipped entirely when the van passes."
    lines.push(
      `<div>${conditionChip(describeCondition(event.when, keyName), "only if")} <span class="cond-note">${esc(otherwise)}</span></div>`,
    )
  }
  // Amber marks a key-item gate (like the pills); purple a layer-only gate (like layer badges).
  const tone = event.when ? " trigger-gated" : event.layer ? " trigger-layer" : ""
  return `<div class="trigger${tone}"><h5>Trigger</h5>${lines.join("")}</div>`
}

type DiagramMarker = {
  kind: "site" | "event"
  id: string
  x: number
  mile: number
  icon: string
  name: string
  layer?: string
  /** Described key-item condition on an event (ADR 0248). */
  gate?: string
  isDestination?: boolean
  arrivalText?: string
}

type MarkerCluster = {
  x: number
  items: DiagramMarker[]
}

function clusterMarkers(markers: DiagramMarker[], minGapPx: number): MarkerCluster[] {
  const sorted = [...markers].sort((a, b) => a.x - b.x)
  const clusters: MarkerCluster[] = []
  for (const m of sorted) {
    const prev = clusters[clusters.length - 1]
    if (prev && m.x - prev.x < minGapPx) {
      prev.items.push(m)
      prev.x = prev.items.reduce((sum, it) => sum + it.x, 0) / prev.items.length
    } else {
      clusters.push({ x: m.x, items: [m] })
    }
  }
  return clusters
}

/** Rough advance width so diagram labels are not clipped by the track. */
function textWidthPx(text: string, fontPx: number): number {
  let width = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    width += code > 0xff ? fontPx * 1.15 : fontPx * 0.62
  }
  return width
}

function renderRouteDiagram(
  map: TripMap,
  rows: TrackRow[],
  scale: number,
  arrivals: ReadonlyMap<string, number>,
  fuel: FuelProjection,
): string {
  const altById = new Map((map.routes ?? []).map((r) => [r.id, r]))
  let labelWidth = 0
  for (const row of rows) {
    const alt = altById.get(row.route)
    const subLabel = alt?.layer
      ? `layer: ${layerDisplayName(map, alt.layer)}`
      : `${round1(row.length)} mi`
    labelWidth = Math.max(
      labelWidth,
      textWidthPx(routeDisplayName(map, row.route), 12),
      textWidthPx(subLabel, 10),
    )
  }
  const padLeft = Math.max(155, Math.ceil(labelWidth + 28))
  const padRight = 44
  const padTop = 34
  const rowHeight = 76
  const fuelGap = 16
  const fuelBandH = 54
  const trackWidth = Math.max(760, Math.min(2400, Math.round(scale * 14)))
  const width = padLeft + trackWidth + padRight
  const fuelTop = padTop + rows.length * rowHeight + fuelGap
  const height = fuelTop + fuelBandH + 22

  const xOf = (mile: number) => padLeft + (mile / scale) * trackWidth
  const yOf = (rowIndex: number) => padTop + rowIndex * rowHeight + 26
  const rowIndexById = new Map(rows.map((r, i) => [r.route, i]))

  const connectors: string[] = []
  const roads: string[] = []
  const pins: string[] = []

  rows.forEach((row, index) => {
    const y = yOf(index)
    const x1 = xOf(row.x)
    const x2 = xOf(row.x + row.length)
    const alt = altById.get(row.route)
    const isOutcomeFork = alt?.entry.kind === "outcome"
    const isLayerGated = Boolean(alt?.layer)

    if (row.fork) {
      const parentIdx = rowIndexById.get(row.fork.route)
      if (parentIdx !== undefined) {
        const py = yOf(parentIdx)
        const stroke = isOutcomeFork ? "#b45309" : "#2563eb"
        const dash = isOutcomeFork || isLayerGated ? ' stroke-dasharray="5 3"' : ""
        connectors.push(
          `<path d="M ${x1.toFixed(1)} ${py.toFixed(1)} C ${x1.toFixed(1)} ${((py + y) / 2).toFixed(1)}, ${x1.toFixed(1)} ${((py + y) / 2).toFixed(1)}, ${x1.toFixed(1)} ${y.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="2"${dash} />`,
        )
      }
    }

    if (row.end && "route" in row.end) {
      const targetIdx = rowIndexById.get(row.end.route)
      if (targetIdx !== undefined) {
        const targetRow = rows[targetIdx]!
        const ty = yOf(targetIdx)
        const tx = xOf(targetRow.x + row.end.mile)
        const stroke = isOutcomeFork ? "#b45309" : "#2563eb"
        connectors.push(
          `<path d="M ${x2.toFixed(1)} ${y.toFixed(1)} C ${x2.toFixed(1)} ${((y + ty) / 2).toFixed(1)}, ${tx.toFixed(1)} ${((y + ty) / 2).toFixed(1)}, ${tx.toFixed(1)} ${ty.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="3 3" />`,
        )
      }
    }

    const roadStroke =
      row.route === MAIN_ROUTE_ID ? "#1f2937" : isOutcomeFork ? "#b45309" : "#2563eb"
    const roadDash = isLayerGated ? ' stroke-dasharray="6 4"' : ""
    roads.push(
      `<line x1="${x1.toFixed(1)}" y1="${y.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${roadStroke}" stroke-width="3" stroke-linecap="round"${roadDash} />`,
    )
    const label = routeDisplayName(map, row.route)
    const subLabel = alt?.layer ? `layer: ${layerDisplayName(map, alt.layer)}` : `${round1(row.length)} mi`
    roads.push(
      `<text x="8" y="${(y - 2).toFixed(1)}" font-size="12" font-weight="600" fill="#111827">${esc(label)}</text>`,
      `<text x="8" y="${(y + 13).toFixed(1)}" font-size="10" fill="#6b7280">${esc(subLabel)}</text>`,
    )

    const rowMarkers: DiagramMarker[] = [
      ...mapSites(map)
        .filter((s) => siteRoute(s) === row.route)
        .map((s) => {
          const arrivalMs = arrivals.get(s.id)
          return {
            kind: "site" as const,
            id: s.id,
            x: xOf(row.x + s.mile),
            mile: s.mile,
            icon: s.icon,
            name: s.name,
            ...(s.layer ? { layer: s.layer } : {}),
            isDestination: s.role === "destination",
            ...(arrivalMs !== undefined ? { arrivalText: formatArrivalMinutes(arrivalMs) } : {}),
          }
        }),
      ...mapEvents(map)
        .filter((e) => eventTrigger(e) === "mile" && e.mile !== undefined && siteRoute(e) === row.route)
        .map((e) => ({
          kind: "event" as const,
          id: e.id,
          x: xOf(row.x + e.mile!),
          mile: e.mile!,
          icon: e.icon,
          name: e.name,
          ...(e.layer ? { layer: e.layer } : {}),
          ...(e.when
            ? { gate: describeCondition(e.when, (id) => keyDisplayName(map, id)) }
            : {}),
        })),
    ]

    const clusters = clusterMarkers(rowMarkers, 36)
    clusters.forEach((cluster, cIdx) => {
      const cx = cluster.x
      const labelY = cIdx % 2 === 0 ? y - 14 : y + 25
      if (cluster.items.length === 1) {
        const m = cluster.items[0]!
        const gated = Boolean(m.layer)
        const layerTag = m.layer ? ` [${layerDisplayName(map, m.layer)}]` : ""
        const gateTag = m.gate ? ` · only if ${m.gate}` : ""
        const tip = `${m.icon} ${m.name} (mi ${round1(m.mile)}${m.arrivalText ? `, ${m.arrivalText}` : ""}${layerTag}${gateTag})`
        const anchorId = m.kind === "site" ? `site-${m.id}` : `event-${m.id}`
        if (m.kind === "site") {
          const fill = m.isDestination ? "#1f6f43" : "#ffffff"
          const stroke = m.isDestination ? "#1f6f43" : gated ? "#7c3aed" : "#1f6f43"
          const dash = gated ? ' stroke-dasharray="2 2"' : ""
          pins.push(
            `<a href="#${esc(anchorId)}" class="diagram-pin"><title>${esc(tip)}</title><circle cx="${cx.toFixed(1)}" cy="${y.toFixed(1)}" r="5.5" fill="${fill}" stroke="${stroke}" stroke-width="2"${dash} /><text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="10" fill="#111827">${esc(m.icon)} ${esc(m.name)}</text></a>`,
          )
        } else {
          const stroke = gated ? "#7c3aed" : "#dc2626"
          const dash = gated ? ' stroke-dasharray="2 2"' : ""
          pins.push(
            `<a href="#${esc(anchorId)}" class="diagram-pin"><title>${esc(tip)}</title><polygon points="${cx.toFixed(1)},${(y - 6).toFixed(1)} ${(cx - 5.5).toFixed(1)},${(y + 5).toFixed(1)} ${(cx + 5.5).toFixed(1)},${(y + 5).toFixed(1)}" fill="#fef2f2" stroke="${stroke}" stroke-width="1.5"${dash} /><text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="9.5" fill="#991b1b">${m.gate ? "🔑 " : ""}${esc(m.icon)} ${esc(m.name)}</text></a>`,
          )
        }
      } else {
        const hasGated = cluster.items.some((m) => Boolean(m.layer))
        const first = cluster.items[0]!
        const anchorId = first.kind === "site" ? `site-${first.id}` : `event-${first.id}`
        const tip = cluster.items
          .map(
            (m) =>
              `${m.icon} ${m.name} (mi ${round1(m.mile)}${m.arrivalText ? `, ${m.arrivalText}` : ""}${m.layer ? ` [${layerDisplayName(map, m.layer)}]` : ""}${m.gate ? ` · only if ${m.gate}` : ""})`,
          )
          .join("\n")
        const stroke = hasGated ? "#7c3aed" : "#1f6f43"
        const dash = hasGated ? ' stroke-dasharray="3 2"' : ""
        const countLabel = `${cluster.items.length} stops`
        pins.push(
          `<a href="#${esc(anchorId)}" class="diagram-pin diagram-cluster"><title>${esc(tip)}</title><rect x="${(cx - 14).toFixed(1)}" y="${(y - 9).toFixed(1)}" width="28" height="18" rx="9" fill="#1f6f43" stroke="${stroke}" stroke-width="1.5"${dash} /><text x="${cx.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#ffffff">${cluster.items.length}</text><text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="9.5" fill="#374151">${esc(countLabel)}</text></a>`,
        )
      }
    })
  })

  const mainMiles = routeMiles(map.route)
  const fuelW = Math.max(1, xOf(mainMiles) - padLeft)
  const fuelY = (gallons: number) =>
    fuelTop + (fuel.tankGallons > 0 ? fuelBandH - (gallons / fuel.tankGallons) * fuelBandH : fuelBandH)
  const lowY = fuelTop + fuelBandH - fuel.lowPct * fuelBandH
  const fuelPoints = fuel.points
    .map((p) => `${xOf(p.mile).toFixed(1)},${fuelY(p.gallons).toFixed(1)}`)
    .join(" ")
  const fuelStopMarks = fuel.stops
    .map((stop) => {
      const sx = xOf(stop.mile).toFixed(1)
      const label = stop.stops ? `⛽ ${stop.name}` : `· ${stop.name}`
      const fill = stop.stops ? "#111827" : "#6b7280"
      return `<line x1="${sx}" y1="${fuelTop}" x2="${sx}" y2="${fuelTop + fuelBandH}" stroke="#d1d5db" stroke-width="1" stroke-dasharray="2 2" />
        <text x="${sx}" y="${fuelTop + fuelBandH + 13}" text-anchor="middle" font-size="9.5" fill="${fill}">${esc(label)}</text>`
    })
    .join("\n        ")
  const dryLine =
    fuel.emptyAtMile !== null
      ? `<line x1="${xOf(fuel.emptyAtMile).toFixed(1)}" y1="${fuelTop}" x2="${xOf(fuel.emptyAtMile).toFixed(1)}" y2="${fuelTop + fuelBandH}" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 3" />`
      : ""
  const fuelStatusText =
    fuel.emptyAtMile !== null
      ? `Runs dry at mile ${fuel.emptyAtMile.toFixed(1)}`
      : fuel.lowAtMile !== null
        ? `Low at mile ${fuel.lowAtMile.toFixed(1)}`
        : "Never low"
  const fuelStatusClass = fuel.emptyAtMile !== null ? "status-danger" : "status-muted"

  return `<figure class="diagram">
  <div class="diagram-toolbar" aria-label="Diagram zoom and pan controls">
    <button type="button" data-diagram-action="zoom-out" title="Zoom out">−</button>
    <span class="diagram-zoom-label" data-diagram-zoom>100%</span>
    <button type="button" data-diagram-action="zoom-in" title="Zoom in">+</button>
    <button type="button" data-diagram-action="reset" title="Reset view">Reset</button>
    <span class="diagram-hint">Drag to pan · Ctrl/⌘ + scroll to zoom · Hover or click markers</span>
  </div>
  <div class="diagram-viewport" data-diagram-viewport>
    <div class="diagram-stage" data-diagram-stage>
      <svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Trip route and fuel diagram">
        ${connectors.join("\n        ")}
        ${roads.join("\n        ")}
        ${pins.join("\n        ")}
        <g aria-label="Gas along the main road if nobody votes">
          <text x="8" y="${(fuelTop + 18).toFixed(1)}" font-size="11.5" font-weight="600" fill="#111827">Fuel (main)</text>
          <text x="8" y="${(fuelTop + 32).toFixed(1)}" font-size="9.5" fill="#6b7280">if nobody votes</text>
          <rect x="${padLeft}" y="${fuelTop}" width="${fuelW.toFixed(1)}" height="${fuelBandH}" fill="#f9fafb" stroke="#e5e7eb" />
          <rect x="${padLeft}" y="${lowY.toFixed(1)}" width="${fuelW.toFixed(1)}" height="${(fuelTop + fuelBandH - lowY).toFixed(1)}" fill="#ffedd5" />
          ${fuelStopMarks}
          <polyline points="${fuelPoints}" fill="none" stroke="#16a34a" stroke-width="2.5" />
          ${dryLine}
        </g>
      </svg>
    </div>
  </div>
  <figcaption class="legend">
    <span><i class="swatch swatch-main"></i> Main road</span>
    <span><i class="swatch swatch-vote"></i> Vote fork</span>
    <span><i class="swatch swatch-outcome"></i> Outcome / divert fork</span>
    <span><i class="swatch swatch-layer"></i> Layer-gated</span>
    <span>🔑 Event needs a key item</span>
    <span>▲ Mile event</span>
    <span><span class="legend-cluster">N</span> Consolidated stops</span>
    <span class="legend-fuel ${fuelStatusClass}">⛽ ${esc(fuelStatusText)}</span>
  </figcaption>
</figure>`
}

function renderFlowSection(outline: TripFlowOutline, dir: ItemDirectory): string {
  const blocks: string[] = []
  const linear = outline.routes.length === 0 && outline.layers.length === 0
  if (linear) {
    blocks.push(`<p class="muted">One road, no layers.</p>`)
  }

  if (outline.routes.length > 0) {
    const items = outline.routes
      .map((route) => {
        const endText =
          route.end.kind === "rejoin"
            ? `rejoins ${routeProseName(outline, route.end.route)} at mile ${round1(route.end.mile)}`
            : "ends at its own destination"
        const entryHtml =
          route.entry.kind === "vote"
            ? esc(`The room votes${route.entry.mystery ? " (mystery)" : ""}; no votes = ${route.entry.default === "take" ? "take it" : "stay"}.`)
            : route.divertedBy.length > 0
              ? `Taken when diverted by ${sourcesHtml(route.divertedBy, "")}.`
              : "Nothing diverts to it yet."
        const layerText = route.layer ? ` Exists only while ${route.layer} is unlocked.` : ""
        return `<div class="flow-item">
          <div class="flow-title">${esc(route.icon ?? "🛣️")} ${esc(route.name)} · ${round1(route.miles)} mi</div>
          <div class="muted">Forks off ${esc(routeProseName(outline, route.from.route))} at mile ${round1(route.from.mile)}; ${esc(endText)}.</div>
          <div class="muted">${entryHtml}${esc(layerText)}</div>
        </div>`
      })
      .join("\n")
    blocks.push(`<div class="flow-group"><h3>Alternate routes</h3>${items}</div>`)
  }

  if (outline.layers.length > 0) {
    const items = outline.layers
      .map((layer) => {
        const unlockers = sourcesHtml([...layer.unlockedBy, ...layer.maps], "nothing (it never appears)")
        const lockText =
          layer.lockedBy.length > 0 ? `; locked by ${sourcesHtml(layer.lockedBy, "")}` : ""
        const contents =
          [...layer.sites, ...layer.events, ...layer.forks.map((f) => `${f} fork`)].join(", ") || "Empty."
        return `<div class="flow-item">
          <div class="flow-title">${esc(layer.icon)} ${esc(layer.name)}</div>
          <div class="muted">Unlocked by ${unlockers}${lockText}.</div>
          <div class="muted">Contains: ${esc(contents)}</div>
        </div>`
      })
      .join("\n")
    blocks.push(`<div class="flow-group"><h3>Layers</h3>${items}</div>`)
  }

  if (outline.keyItems.length > 0) {
    const items = outline.keyItems
      .map(
        (key) => `<div class="flow-item">
          <div class="flow-title">${esc(key.icon)} ${renderItemChip(tripKeyItemDefinitionId(key.id), dir, key.name)} · key item</div>
          <div class="muted">Given by ${sourcesHtml(key.givenBy, "nothing")}; taken by ${sourcesHtml(key.takenBy, "nothing")}; sold at ${esc(key.soldAt.join(", ") || "no site")}; read by ${esc(key.readBy.join(", ") || "nothing")}.</div>
        </div>`,
      )
      .join("\n")
    blocks.push(`<div class="flow-group"><h3>Key items</h3>${items}</div>`)
  }

  if (outline.challenges.length > 0) {
    const items = outline.challenges
      .map(
        (challenge) => `<div class="flow-item">
          <div class="flow-title">🧩 ${esc(challenge.stop)} · challenge</div>
          <div class="muted">${challenge.crawls ? "Slows" : "Holds"} the van until the room solves ${esc(challenge.prompt ?? challenge.id)}.</div>
        </div>`,
      )
      .join("\n")
    blocks.push(`<div class="flow-group"><h3>Challenges</h3>${items}</div>`)
  }

  if (outline.maps.length > 0) {
    const items = outline.maps
      .map(
        (item) => `<div class="flow-item">
          <div class="flow-title">${esc(item.icon)} ${renderItemChip(roadTripItemId(tripMapItemShortId(item.id)), dir, item.name)} · trip map</div>
          <div class="muted">Reveals ${esc(item.layers.join(", ") || "nothing yet")}; sold at ${esc(item.soldAt.join(", ") || "no site yet")}.</div>
        </div>`,
      )
      .join("\n")
    blocks.push(`<div class="flow-group"><h3>Trip maps</h3>${items}</div>`)
  }

  const rows = outline.paths
    .map(
      (path) => `<tr>
        <td>${esc(path.label)}${path.destination ? ` → ${esc(path.destination)}` : ""}</td>
        <td class="num">${round1(path.miles)}</td>
        <td class="num">${Math.round(path.driveMinutes + path.expectedParkMinutes)}</td>
        <td class="${path.emptyAtMile !== null ? "status-danger" : ""}">${path.emptyAtMile !== null ? `dry at mile ${round1(path.emptyAtMile)}` : "ok"}</td>
      </tr>`,
    )
    .join("\n")

  const cappedNote = outline.capped
    ? `<p class="warn-note">Too many forks to list every path; showing the main road.</p>`
    : ""

  blocks.push(`<div class="flow-group">
    <h3>Paths if nobody votes${outline.layers.length > 0 ? ", every layer unlocked" : ""}</h3>
    <div class="table-scroll">
    <table>
      <thead><tr><th>Path</th><th class="num">Miles</th><th class="num">Minutes</th><th>Fuel</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    </div>
    ${cappedNote}
  </div>`)

  return blocks.join("\n")
}

function renderSiteCard(
  map: TripMap,
  site: TripSite,
  dir: ItemDirectory,
): string {
  const keyName = (id: string) => keyDisplayName(map, id)
  const badges: string[] = []
  badges.push(`mile ${round1(site.mile)}`)
  badges.push(routeDisplayName(map, siteRoute(site)))
  if (site.role === "destination") badges.push("Destination")
  else if (site.mandatory) badges.push("Mandatory")
  else badges.push("Optional")
  if (site.secret === false) badges.push("Visible ahead (?)")

  const parkMinutes = site.parkMinutes ?? map.tuning.parkMinutes
  badges.push(`Park ${round1(parkMinutes)} min`)
  if (site.parkedStatus) badges.push(`Status: "${site.parkedStatus}"`)

  const parts: string[] = []
  parts.push(`<div class="road-sign">
    <div class="road-sign-inner">
      <div class="road-sign-head">
        <h4>${esc(site.icon)} ${esc(site.name)}</h4>
        <span class="road-sign-id">${esc(site.id)}</span>
      </div>
      <p class="road-sign-desc">${esc(site.description)}</p>
    </div>
  </div>`)

  const badgeHtml = badges
    .map(badgeSpan)
    .join("")
  parts.push(`<div class="badges">${badgeHtml}</div>`)

  if (isHttpsUrl(site.imageUrl)) {
    parts.push(`<img class="site-img" src="${esc(site.imageUrl)}" alt="${esc(site.name)}" />`)
  }

  // Skip poll info for optional non-destination sites
  if (site.role !== "destination" && !site.mandatory) {
    const sp = site.skipPoll
    const def = sp?.default ?? map.tuning.skipPoll.default
    const lead = sp?.leadMinutes ?? map.tuning.skipPoll.leadMinutes
    const bits = [
      `default: ${def}`,
      `lead: ${round1(lead)} min`,
      sp?.mystery ? "mystery" : null,
      sp?.question ? `question: "${sp.question}"` : null,
    ].filter(Boolean)
    parts.push(`<div class="meta-line"><strong>Skip poll:</strong> ${esc(bits.join(" · "))}</div>`)
  }

  // Story beats
  const siteStory = renderStoryBeats(map, site.beats, "site", dir)
  if (siteStory) parts.push(siteStory)

  // Sounds mention only
  if (site.narrativeSounds && site.narrativeSounds.length > 0) {
    const triggers = Array.from(new Set(site.narrativeSounds.map((s) => s.trigger)))
    parts.push(
      `<div class="meta-line"><strong>Audio:</strong> plays a sound on ${esc(triggers.join(" and "))}</div>`,
    )
  }

  if (site.lore) {
    parts.push(
      `<details class="collapsible"><summary>Lore</summary><div class="collapsible-body"><p class="prose">${esc(site.lore)}</p></div></details>`,
    )
  }

  // Shop (offers + physical media records)
  const pm = site.services?.physicalMedia
  if (site.shop || pm) {
    const shopMeta: string[] = []
    if (site.shop?.title) shopMeta.push(`Title: ${site.shop.title}`)
    if (site.shop?.buybackRate !== undefined) {
      shopMeta.push(`Buyback: ${Math.round(site.shop.buybackRate * 100)}%`)
    }
    if (site.shop?.sample) {
      shopMeta.push(`Sample: ${site.shop.sample.count} picks (${site.shop.sample.weights} weights)`)
    } else if (site.shop?.offers && site.shop.offers.length > 0) {
      shopMeta.push("Shelf: all offers shown")
    }
    const shopParts: string[] = []
    if (shopMeta.length > 0) {
      shopParts.push(`<div class="muted">${esc(shopMeta.join(" · "))}</div>`)
    }
    if (site.shop?.openingMessage) {
      shopParts.push(`<p class="prose"><em>"${esc(site.shop.openingMessage)}"</em></p>`)
    }
    if (site.shop?.offers && site.shop.offers.length > 0) {
      const offerItems = site.shop.offers
        .map((offer) => {
          const chip = renderItemChip(offer.definitionId, dir)
          const price = offer.basePrice !== undefined ? `${offer.basePrice} coins` : "catalog price"
          const stock = offer.stock !== undefined ? ` · stock ${offer.stock}` : ""
          const when = offer.when ? ` ${conditionChip(describeCondition(offer.when, keyName))}` : ""
          return `<li>${chip} (${esc(price)}${esc(stock)})${when}</li>`
        })
        .join("")
      shopParts.push(`<ul>${offerItems}</ul>`)
    }
    if (pm) {
      const recLines: string[] = []
      if (pm.library) {
        const fmts = pm.library.formats?.join(", ") || "all formats"
        const genres = pm.library.genres?.join(", ") || "all genres"
        recLines.push(`<li><strong>Record library:</strong> ${esc(fmts)} · ${esc(genres)}</li>`)
      }
      if ("picks" in pm && pm.picks && pm.picks.length > 0) {
        const pickItems = pm.picks
          .map((p) => {
            const meta = [p.year ? String(p.year) : null, p.format ?? null].filter(Boolean).join(", ")
            const lore = p.lore ? ` — ${p.lore}` : ""
            return `<li>${esc(p.artist)} — <em>${esc(p.title)}</em>${meta ? ` (${esc(meta)})` : ""}${esc(lore)}</li>`
          })
          .join("")
        recLines.push(`<li><strong>Record picks:</strong><ul>${pickItems}</ul></li>`)
      }
      const recordCount = "count" in pm ? pm.count : undefined
      const sample = recordCount ?? DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT
      const countLabel =
        recordCount === "all"
          ? "every record in the bin"
          : `${sample} distinct pick${sample === 1 ? "" : "s"} per traveler`
      recLines.push(`<li><strong>Record sample:</strong> ${esc(countLabel)}</li>`)
      if (recLines.length > 0) {
        shopParts.push(`<ul>${recLines.join("")}</ul>`)
      }
    }
    const offerCount = site.shop?.offers?.length ?? 0
    const shopSummary = [
      site.shop?.title ? `Shop: ${site.shop.title}` : "Shop",
      offerCount > 0 ? `${offerCount} ${offerCount === 1 ? "offer" : "offers"}` : null,
      pm ? "Records" : null,
    ]
      .filter(Boolean)
      .join(" · ")
    parts.push(
      `<details class="collapsible"><summary>${esc(shopSummary)}</summary><div class="collapsible-body">${shopParts.join("")}</div></details>`,
    )
  }

  // Services (gas, mechanic)
  if (site.services) {
    const svcLines: string[] = []
    const svcTags: string[] = []
    if (site.services.gas) {
      svcTags.push("Gas")
      svcLines.push(`<li><strong>Gas:</strong> ${site.services.gas.pricePerGallon} coins/gal (base)</li>`)
    }
    if (site.services.mechanic) {
      svcTags.push("Mechanic")
      svcLines.push(`<li><strong>Mechanic:</strong> tow destination for engine repairs</li>`)
    }
    if (svcLines.length > 0) {
      const svcSummary = `Services (${svcTags.join(", ")})`
      parts.push(
        `<details class="collapsible"><summary>${esc(svcSummary)}</summary><div class="collapsible-body"><ul>${svcLines.join("")}</ul></div></details>`,
      )
    }
  }

  const gatedClass = site.layer ? " card-gated" : ""
  return `<article id="site-${esc(site.id)}" class="card site-card${gatedClass}" data-mile="${site.mile}">${parts.join("\n")}</article>`
}

function renderEventCard(
  map: TripMap,
  event: TripEvent,
  dir: ItemDirectory,
): string {
  const trigger = eventTrigger(event)
  const badges: string[] = []
  if (trigger === "fuel") {
    badges.push("Trigger: out of fuel")
  } else {
    badges.push(`mile ${round1(event.mile ?? 0)}`)
    badges.push(routeDisplayName(map, siteRoute(event)))
  }
  if (event.when) badges.push("🔑 Key-gated")
  if (event.parkMinutes !== undefined) {
    const status = event.parkedStatus ? `: ${event.parkedStatus}` : ""
    badges.push(`Stops ${round1(event.parkMinutes)} min${status}`)
  }

  const parts: string[] = []
  parts.push(`<div class="card-header">
    <h4>${esc(event.icon)} ${esc(event.name)} <span class="id-tag">${esc(event.id)}</span></h4>
    <div class="badges">${badges.map(badgeSpan).join("")}</div>
  </div>`)

  parts.push(renderEventTrigger(map, event))
  const eventStory = renderStoryBeats(map, event.beats, "event", dir)
  if (eventStory) parts.push(eventStory)
  const mileAttr = event.mile !== undefined ? ` data-mile="${event.mile}"` : ""
  const gatedClass = event.layer ? " card-gated" : ""
  return `<article id="event-${esc(event.id)}" class="card event-card${gatedClass}"${mileAttr}>${parts.join("\n")}</article>`
}

function renderForkCard(
  map: TripMap,
  alt: NonNullable<TripMap["routes"]>[number],
  outline: TripFlowOutline,
): string {
  const flowRoute = outline.routes.find((r) => r.id === alt.id)
  const isOutcome = alt.entry.kind === "outcome"
  const badges: string[] = [
    `mile ${round1(alt.from.mile)}`,
    isOutcome ? "Outcome / divert fork" : "Vote fork",
    `${round1(alt.driveMinutes)} min`,
  ]

  let detailHtml: string
  if (alt.entry.kind === "vote") {
    const q = alt.entry.question ? `"${alt.entry.question}"` : `Take ${alt.name}?`
    const lead = alt.entry.leadMinutes ?? map.tuning.skipPoll.leadMinutes
    const bits = [
      `lead ${round1(lead)} min`,
      `default: ${alt.entry.default === "take" ? "take it" : "stay"}`,
      alt.entry.mystery ? "mystery" : null,
    ].filter(Boolean)
    detailHtml = `<p class="prose"><strong>Fork poll:</strong> ${esc(q)}</p><div class="muted">${esc(bits.join(" · "))}</div>`
  } else {
    const diverted = flowRoute?.divertedBy ?? []
    const text =
      diverted.length > 0
        ? `Taken when diverted by ${sourcesHtml(diverted, "")}.`
        : "Taken only when diverted by an outcome (nothing diverts to it yet)."
    detailHtml = `<p class="prose">${text}</p>`
  }

  const gatedClass = alt.layer ? " card-gated" : ""
  const kindClass = isOutcome ? " fork-card-outcome" : " fork-card-vote"
  const badgeHtml = badges
    .map(badgeSpan)
    .join("")

  return `<article id="fork-${esc(alt.id)}" class="card fork-card${kindClass}${gatedClass}" data-mile="${alt.from.mile}">
    <div class="card-header">
      <h4>${esc(alt.icon ?? "🛣️")} Fork: ${esc(alt.name)}</h4>
      <button type="button" class="lane-back-btn" data-focus-route="${esc(alt.id)}">Focus route →</button>
    </div>
    <div class="badges">${badgeHtml}</div>
    ${detailHtml}
  </article>`
}

function renderRoadsSection(
  map: TripMap,
  rows: TrackRow[],
  dir: ItemDirectory,
  arrivals: ReadonlyMap<string, number>,
  eventArrivals: ReadonlyMap<string, number | null>,
  outline: TripFlowOutline,
): string {
  const altById = new Map((map.routes ?? []).map((r) => [r.id, r]))
  const mainLength = Math.max(1, rows.find((r) => r.route === MAIN_ROUTE_ID)?.length ?? routeMiles(map.route))

  const segmentHeight = (deltaMiles: number) => segmentHeightPx(deltaMiles, mainLength)

  const lanes = rows.map((row) => {
    const entries = boardEntriesForLane(map, row.route)

    const alt = altById.get(row.route)
    const isMain = row.route === MAIN_ROUTE_ID
    const forkKind = isMain ? "main" : alt?.entry.kind === "outcome" ? "outcome" : "vote"
    const isLayerGated = Boolean(alt?.layer)
    const routeName = routeDisplayName(map, row.route)

    let forkSummary = `${round1(row.length)} mi`
    if (alt) {
      const parentName = routeDisplayName(map, alt.from.route ?? MAIN_ROUTE_ID)
      const endText =
        alt.end.kind === "rejoin"
          ? `rejoins ${routeDisplayName(map, alt.end.route ?? alt.from.route ?? MAIN_ROUTE_ID)} at mi ${round1(alt.end.mile)}`
          : "own destination"
      forkSummary = `Forks off ${parentName} at mi ${round1(alt.from.mile)} · ${round1(row.length)} mi · ${endText}`
    }

    // Vertical spine of cards spaced by relative mile distance
    const spineParts: string[] = []
    let prevMile = 0
    for (const entry of entries) {
      const delta = Math.max(0, entry.mile - prevMile)
      const h = segmentHeight(delta)
      const deltaLabel = delta > 0.05 ? `+${round1(delta)} mi` : ""
      spineParts.push(
        `<div class="road-segment" style="height:${h}px">${deltaLabel ? `<span class="road-delta">${esc(deltaLabel)}</span>` : ""}</div>`,
      )
      let etaMs: number | undefined
      let entryLayer: string | undefined
      if (entry.kind === "site") {
        etaMs = arrivals.get(entry.site.id)
        entryLayer = entry.site.layer
      } else if (entry.kind === "event") {
        const evEta = eventArrivals.get(entry.event.id)
        if (evEta !== null && evEta !== undefined) etaMs = evEta
        entryLayer = entry.event.layer
      } else {
        entryLayer = entry.route.layer
      }
      const cardHtml =
        entry.kind === "site"
          ? renderSiteCard(map, entry.site, dir)
          : entry.kind === "event"
            ? renderEventCard(map, entry.event, dir)
            : renderForkCard(map, entry.route, outline)
      const etaPill =
        etaMs !== undefined
          ? `<span class="eta-pill">${esc(formatArrivalMinutes(etaMs))}</span>`
          : `<span class="eta-pill eta-pill-muted">mi ${round1(entry.mile)}</span>`
      const mileSub = etaMs !== undefined ? `<span class="eta-mile">mi ${round1(entry.mile)}</span>` : ""
      const layerPill = entryLayer
        ? `<span class="badge badge-layer timeline-layer" title="Layer: ${esc(layerDisplayName(map, entryLayer))}">${esc(layerDisplayName(map, entryLayer))}</span>`
        : ""
      spineParts.push(
        `<div class="timeline-row"><div class="timeline-gutter"><div class="timeline-time">${etaPill}${mileSub}</div>${layerPill}</div><div class="timeline-content">${cardHtml}</div></div>`,
      )
      prevMile = entry.mile
    }
    const tailDelta = Math.max(0, row.length - prevMile)
    if (tailDelta > 0.05) {
      spineParts.push(
        `<div class="road-segment road-segment-tail" style="height:${segmentHeight(tailDelta)}px"><span class="road-delta">+${round1(tailDelta)} mi</span></div>`,
      )
    }
    const spineHtml =
      entries.length > 0
        ? spineParts.join("\n")
        : `<p class="muted">No sites or events on this road.</p>`

    // Thin vertical rail representation when unfocused (aligned to main road's fork/rejoin miles via script)
    const forkMileAttr = !isMain ? ` data-fork-mile="${row.x}"` : ""
    const rejoinMile = rejoinMileForRow(rows, row)
    const rejoinMileAttr = rejoinMile !== null ? ` data-rejoin-mile="${rejoinMile}"` : ""
    const railStyleAttr = !isMain
      ? (() => {
          const startPct = Math.max(0, Math.min(92, (row.x / mainLength) * 100))
          const endMile = rejoinMile !== null ? rejoinMile : mainLength
          const spanPct = Math.max(4, Math.min(100 - startPct, ((endMile - row.x) / mainLength) * 100))
          return ` style="top:${startPct.toFixed(2)}%;height:${spanPct.toFixed(2)}%"`
        })()
      : ""
    const railEntries = entries.filter((e) => e.kind !== "fork")
    const railDots = railEntries
      .map((entry) => {
        const pct = row.length > 0 ? Math.max(4, Math.min(96, (entry.mile / row.length) * 100)) : 50
        const dotClass = entry.kind === "event" ? "rail-dot rail-dot-event" : "rail-dot"
        const tip =
          entry.kind === "site"
            ? `${entry.site.icon} ${entry.site.name} (mi ${round1(entry.mile)})`
            : `${entry.event.icon} ${entry.event.name} (mi ${round1(entry.mile)})`
        return `<span class="${dotClass}" style="top:${pct.toFixed(1)}%" title="${esc(tip)}"></span>`
      })
      .join("")

    let endCapHtml = `<div class="road-end-cap" data-mile="${row.length}"></div>`
    if (alt) {
      if (alt.end.kind === "rejoin") {
        const targetId = alt.end.route ?? alt.from.route ?? MAIN_ROUTE_ID
        const targetName = routeDisplayName(map, targetId)
        endCapHtml = `<button type="button" class="road-rejoin-cap" data-focus-route="${esc(targetId)}" data-mile="${row.length}">← Rejoins ${esc(targetName)} at mi ${round1(alt.end.mile)}</button>`
      } else {
        endCapHtml = `<div class="road-start-cap" data-mile="${row.length}">Ends at own destination</div>`
      }
    }

    return `<div class="road-lane lane-${forkKind}${isLayerGated ? " lane-gated" : ""}" data-road-lane="${esc(row.route)}" data-focused="${isMain ? "true" : "false"}">
      <button type="button" class="lane-rail" data-focus-route="${esc(row.route)}"${forkMileAttr}${rejoinMileAttr}${railStyleAttr} title="Click to focus ${esc(routeName)} (${esc(forkSummary)})">
        <span class="rail-header">${esc(routeName)}</span>
        <span class="rail-meta">${esc(isMain ? `${round1(row.length)} mi` : `mi ${round1(row.x)}`)}</span>
        <span class="rail-line">${railDots}</span>
        <span class="rail-count">${railEntries.length} ${railEntries.length === 1 ? "stop" : "stops"}</span>
      </button>
      <div class="lane-expanded">
        <div class="lane-head">
          <div>
            <h3>${esc(routeName)}</h3>
            <div class="muted">${esc(forkSummary)}</div>
          </div>
          ${!isMain ? `<button type="button" class="lane-back-btn" data-focus-route="${MAIN_ROUTE_ID}">Back to Main road</button>` : ""}
        </div>
        <div class="road-spine" data-road-spine="${esc(row.route)}">
          <div class="road-start-cap" data-mile="0">Start · mi 0</div>
          ${spineHtml}
          ${endCapHtml}
        </div>
      </div>
    </div>`
  })

  const fuelEvents = mapEvents(map).filter((e) => eventTrigger(e) === "fuel")
  const fuelSection =
    fuelEvents.length > 0
      ? `<div class="road-group">
          <h3>Fuel events</h3>
          ${fuelEvents.map((e) => renderEventCard(map, e, dir)).join("\n")}
        </div>`
      : ""

  const switcher =
    rows.length > 1
      ? `<div class="route-switcher" data-route-switcher>${rows
          .map((row) => {
            const active = row.route === MAIN_ROUTE_ID
            return `<button type="button" class="route-tab" data-focus-route="${esc(row.route)}" data-active="${active ? "true" : "false"}">${esc(routeDisplayName(map, row.route))}</button>`
          })
          .join("")}</div>`
      : ""

  return `${switcher}
  <div class="roads-board" data-roads-board>
    ${lanes.join("\n")}
  </div>
  ${fuelSection}`
}

const STYLES = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: #111827;
  background: #ffffff;
  margin: 0;
  padding: 28px 20px 64px;
  line-height: 1.5;
}
main { max-width: 960px; margin: 0 auto; min-width: 0; }
h1 { margin: 0 0 6px; font-size: 26px; }
h2 { margin: 32px 0 12px; font-size: 18px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; }
h3 { margin: 20px 0 8px; font-size: 15px; }
h4 { margin: 0; font-size: 15px; }
h5 { margin: 10px 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: #4b5563; }
p { margin: 4px 0 8px; }
ul, ol { margin: 4px 0 8px; padding-left: 20px; }
.muted { color: #6b7280; font-size: 13px; }
.masthead { border-bottom: 2px solid #111827; padding-bottom: 14px; margin-bottom: 20px; }
.stats { display: flex; flex-wrap: wrap; gap: 10px 18px; font-size: 13px; color: #374151; margin-top: 8px; }
.diagram { margin: 0; padding: 12px; border: 1px solid #e5e7eb; border-radius: 6px; background: #ffffff; }
.fuel-chart { margin: 12px 0 0; padding: 12px; border: 1px solid #e5e7eb; border-radius: 6px; background: #ffffff; }
.diagram-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px; font-size: 12px; }
.diagram-toolbar button { border: 1px solid #d1d5db; background: #f9fafb; color: #111827; border-radius: 4px; padding: 2px 8px; cursor: pointer; font-size: 12px; }
.diagram-toolbar button:hover { background: #e5e7eb; }
.diagram-zoom-label { min-width: 42px; text-align: center; font-variant-numeric: tabular-nums; color: #374151; }
.diagram-hint { color: #6b7280; margin-left: auto; }
.diagram-viewport { overflow: hidden; border: 1px solid #f3f4f6; border-radius: 4px; background: #fafafa; cursor: grab; touch-action: none; }
.diagram-viewport.is-panning { cursor: grabbing; }
.diagram-stage { transform-origin: 0 0; display: inline-block; }
.diagram-pin { cursor: pointer; text-decoration: none; }
.legend, .fuel-caption { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; font-size: 12px; color: #4b5563; margin-top: 8px; }
.legend { justify-content: flex-start; }
.swatch { display: inline-block; width: 14px; height: 3px; vertical-align: middle; margin-right: 4px; }
.swatch-main { background: #1f2937; }
.swatch-vote { background: #2563eb; }
.swatch-outcome { border-top: 2px dashed #b45309; height: 0; }
.swatch-layer { border-top: 2px dashed #7c3aed; height: 0; }
.legend-cluster { display: inline-block; background: #1f6f43; color: #ffffff; border-radius: 999px; padding: 0 6px; font-size: 10px; font-weight: 700; margin-right: 4px; }
.legend-fuel { margin-left: auto; }
.status-danger { color: #dc2626; font-weight: 600; }
.status-muted { color: #4b5563; }
.flow-group { margin-bottom: 14px; }
.flow-item { margin-bottom: 8px; }
.flow-title { font-weight: 600; font-size: 14px; }
.warn-note { color: #b45309; font-size: 13px; }
.table-scroll { max-width: 100%; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 6px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e5e7eb; }
th { background: #f9fafb; font-weight: 600; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.card { border: 1px solid #d1d5db; border-radius: 6px; padding: 14px 16px; margin-bottom: 14px; break-inside: avoid; min-width: 0; max-width: 100%; overflow-wrap: break-word; }
.event-card { border-left: 4px solid #dc2626; }
.site-card { border-left: 4px solid #1f6f43; }
.fork-card-vote { border-left: 4px solid #2563eb; background: #eff6ff; }
.fork-card-outcome { border-left: 4px dashed #b45309; background: #fffbeb; }
.card-gated { border-left: 4px solid #7c3aed; }
.badge-layer { background: #ede9fe; color: #5b21b6; border: 1.5px solid #7c3aed; font-weight: 600; }
.outcome-pill { display: inline-block; font-size: 12px; font-weight: 600; padding: 1px 7px; border-radius: 4px; }
.outcome-layer { background: #ede9fe; color: #5b21b6; border: 1px solid #7c3aed; }
.outcome-divert { background: #fffbeb; color: #92400e; border: 1px solid #d97706; }
.road-sign {
  background: #1f6f43;
  color: #ffffff;
  border-radius: 8px;
  padding: 4px;
  margin-bottom: 10px;
  font-family: 'Overpass', 'Highway Gothic', 'Roboto Condensed', 'Arial Narrow', system-ui, sans-serif;
}
.road-sign-inner {
  border: 2px solid rgba(255, 255, 255, 0.85);
  border-radius: 5px;
  padding: 8px 12px;
}
.road-sign-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px; }
.road-sign-head h4 { font-size: 17px; letter-spacing: 0.02em; color: #ffffff; }
.road-sign-id { font-size: 11px; color: rgba(255, 255, 255, 0.78); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.road-sign-desc { margin: 4px 0 0; font-size: 13.5px; color: rgba(255, 255, 255, 0.94); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
.card-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 6px; }
.id-tag { font-weight: 400; font-size: 12px; color: #6b7280; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
.badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; background: #f3f4f6; color: #374151; }
.site-img { max-width: min(240px, 100%); max-height: 160px; height: auto; border-radius: 4px; margin: 6px 0; display: block; object-fit: cover; }
.prose { font-size: 14px; white-space: pre-wrap; }
.badge-key { background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; font-weight: 600; }
.cond-note { display: inline; font-size: 12px; line-height: 1.7; padding: 1px 7px; border-radius: 6px; background: #fffbeb; color: #92400e; border: 1px solid #fcd34d; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.cond-chip { display: inline-block; font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; white-space: nowrap; }
.trigger { margin: 8px 0; padding: 8px 10px; border-radius: 8px; background: #f9fafb; border: 1px solid #e5e7eb; font-size: 13px; display: grid; gap: 4px; }
.trigger h5 { margin: 0 0 2px; }
.trigger-gated { background: #fffbeb; border-color: #fcd34d; }
.trigger-layer { background: #f5f3ff; border-color: #c4b5fd; }
.beat-timeline { list-style: none; margin: 6px 0 0; padding: 0 0 0 14px; border-left: 2px solid #d1d5db; display: grid; gap: 10px; }
.beat { position: relative; }
.beat::before { content: ""; position: absolute; left: -20px; top: 5px; width: 10px; height: 10px; border-radius: 999px; background: #fff; border: 2px solid #6b7280; }
.beat-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.beat-at { font-size: 11px; font-weight: 700; padding: 1px 7px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.03em; }
.beat-at-start { background: #dcfce7; color: #166534; }
.beat-at-timed { background: #dbeafe; color: #1e40af; }
.beat-at-end { background: #f3f4f6; color: #374151; }
.beat-variant { font-size: 11px; color: #6b7280; font-style: italic; }
.beat-line { margin: 4px 0 0; }
.speech { display: flex; align-items: flex-start; gap: 10px; margin: 6px 0 0; max-width: 36rem; }
.speech-portrait {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  overflow: hidden;
  flex-shrink: 0;
  background: #f3f4f6;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  line-height: 1;
}
.speech-portrait img { width: 36px; height: 36px; object-fit: cover; display: block; }
.speech-body { min-width: 0; }
.speech-name { margin: 0; font-size: 12px; font-weight: 600; color: #4b5563; line-height: 1.2; }
.speech-bubble {
  margin: 2px 0 0;
  background: #f3f4f6;
  color: #111827;
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 14px;
  white-space: pre-wrap;
}
.beat-outcomes { margin: 4px 0 0; padding-left: 18px; font-size: 14px; }
.beat-note { font-size: 12px; margin: 6px 0 0; }
.meta-line { font-size: 13px; color: #374151; margin: 4px 0; }
.checks-list { font-size: 13px; color: #92400e; }
.item-chip {
  display: inline;
  font: inherit;
  font-weight: 600;
  color: #1f6f43;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  border-radius: 4px;
  padding: 0 5px;
  cursor: pointer;
}
.item-chip:hover { background: #d1fae5; border-color: #6ee7b7; }
.item-modal {
  border: 1px solid #d1d5db;
  border-radius: 8px;
  padding: 0;
  max-width: 440px;
  width: calc(100% - 32px);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
}
.item-modal::backdrop { background: rgba(17, 24, 39, 0.45); }
.item-modal-body { padding: 16px 18px; }
.item-modal-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 8px; }
.item-modal-title { margin: 0; font-size: 16px; }
.item-modal-close { border: 1px solid #d1d5db; background: #f9fafb; border-radius: 4px; padding: 2px 8px; cursor: pointer; font-size: 12px; }
.item-modal-meta { font-size: 12px; color: #6b7280; margin-bottom: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.item-modal-desc { font-size: 14px; color: #111827; margin: 0 0 8px; white-space: pre-wrap; }
.item-modal-note { font-size: 12.5px; color: #4b5563; margin: 0; font-style: italic; }
.collapsible { margin-top: 8px; border: 1px solid #e5e7eb; border-radius: 5px; background: #f9fafb; }
.collapsible summary { padding: 5px 10px; font-size: 12.5px; font-weight: 600; color: #374151; cursor: pointer; user-select: none; }
.collapsible[open] summary { border-bottom: 1px solid #e5e7eb; }
.collapsible-body { padding: 8px 10px; background: #ffffff; border-radius: 0 0 5px 5px; }
/* Side rails stay on wide screens. A phone hides them and uses this row instead,
   so two fork names are not clipped into 42px columns beside the story. */
.route-switcher { display: none; }
.route-tab { border: 1px solid #d1d5db; background: #f9fafb; color: #374151; border-radius: 999px; padding: 3px 10px; font-size: 12px; cursor: pointer; white-space: nowrap; }
.route-tab[data-active="true"] { background: #1f6f43; border-color: #1f6f43; color: #ffffff; font-weight: 600; }
.roads-section { margin-top: 28px; }
.roads-board { display: flex; align-items: stretch; gap: 14px; overflow-anchor: none; }
.road-lane[data-focused="true"] { flex: 1 1 0; min-width: 0; }
.road-lane[data-focused="true"] > .lane-rail { display: none; }
.road-lane[data-focused="false"] { position: relative; flex: 0 0 42px; display: flex; flex-direction: column; align-items: center; overflow: hidden; min-height: 0; }
.road-lane[data-focused="false"] > .lane-expanded { display: none; }
.lane-rail {
  width: 38px;
  min-height: 110px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 8px 2px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #f9fafb;
  color: #374151;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}
.road-lane[data-focused="false"] > .lane-rail[data-fork-mile] { position: absolute; left: 2px; top: 0; }
.road-lane[data-road-lane="main"] > .lane-rail { height: 100%; min-height: 220px; }
.lane-rail:hover { background: #ecfdf5; border-color: #6ee7b7; }
.rail-header { font-size: 11px; font-weight: 600; line-height: 1.1; writing-mode: vertical-rl; text-orientation: mixed; white-space: nowrap; }
.rail-meta { font-size: 10px; color: #6b7280; writing-mode: vertical-rl; text-orientation: mixed; white-space: nowrap; }
.rail-count { font-size: 9.5px; color: #6b7280; writing-mode: vertical-rl; text-orientation: mixed; white-space: nowrap; }
.rail-line { position: relative; flex: 1 1 180px; width: 4px; border-radius: 2px; background: #9ca3af; margin: 4px 0; }
.lane-vote .rail-line { background: #2563eb; }
.lane-outcome .rail-line { background: repeating-linear-gradient(to bottom, #b45309 0 6px, transparent 6px 10px); }
.lane-gated .rail-line { background: repeating-linear-gradient(to bottom, #7c3aed 0 6px, transparent 6px 10px); }
.rail-dot { position: absolute; left: 50%; transform: translate(-50%, -50%); width: 10px; height: 10px; border-radius: 50%; background: #ffffff; border: 2px solid #1f6f43; }
.rail-dot-event { border-color: #dc2626; background: #fef2f2; }
.lane-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; }
.lane-head h3 { margin: 0; }
.lane-back-btn { border: 1px solid #d1d5db; background: #f9fafb; color: #111827; border-radius: 5px; padding: 4px 10px; font-size: 12px; cursor: pointer; }
.lane-back-btn:hover { background: #e5e7eb; }
.road-spine { display: flex; flex-direction: column; align-items: stretch; }
.road-start-cap { align-self: center; margin-left: 108px; font-size: 11px; font-weight: 600; color: #4b5563; background: #f3f4f6; border: 1px solid #d1d5db; border-radius: 999px; padding: 2px 10px; }
.road-rejoin-cap { align-self: center; margin-left: 108px; font-size: 11.5px; font-weight: 600; color: #1d4ed8; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 999px; padding: 3px 12px; cursor: pointer; }
.road-rejoin-cap:hover { background: #dbeafe; }
.road-segment { position: relative; margin-left: 108px; display: flex; align-items: center; justify-content: center; }
.road-segment::before { content: ""; position: absolute; top: 0; bottom: 0; left: 50%; width: 3px; transform: translateX(-50%); background: #9ca3af; }
.lane-vote .road-segment::before { background: #2563eb; }
.lane-outcome .road-segment::before { background: repeating-linear-gradient(to bottom, #b45309 0 8px, transparent 8px 13px); }
.road-delta { position: relative; z-index: 1; font-size: 11px; color: #4b5563; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 999px; padding: 1px 8px; }
.timeline-row { display: flex; align-items: flex-start; gap: 12px; }
.timeline-gutter { flex: 0 0 96px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; padding-top: 10px; text-align: right; }
.timeline-time { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.timeline-layer { writing-mode: vertical-lr; text-orientation: mixed; padding: 6px 3px; max-height: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eta-pill { display: inline-block; font-size: 11.5px; font-weight: 600; font-variant-numeric: tabular-nums; color: #1f2937; white-space: nowrap; }
.eta-pill-muted { color: #6b7280; font-weight: 500; }
.eta-mile { font-size: 10.5px; color: #6b7280; font-variant-numeric: tabular-nums; }
.timeline-content { flex: 1 1 0; min-width: 0; }
.road-spine .card { margin-bottom: 0; }
@media (max-width: 640px) {
  body { padding: 16px 12px 48px; }
  .route-switcher {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    position: sticky;
    top: 0;
    z-index: 4;
    margin: 0 0 10px;
    padding: 8px 0;
    background: #ffffff;
    border-bottom: 1px solid #e5e7eb;
  }
  .route-tab { flex: 0 1 auto; max-width: 100%; padding: 6px 12px; font-size: 13px; white-space: normal; }
  .roads-board { display: block; }
  .road-lane[data-focused="false"] { display: none; }
  .diagram-toolbar, .diagram-hint { display: none; }
  .diagram-viewport { overflow: auto; touch-action: auto; max-height: 70vh; }
  .cond-chip { white-space: normal; }
  .timeline-row { gap: 6px; align-items: stretch; }
  .timeline-gutter { flex: 0 0 28px; align-items: center; justify-content: flex-start; gap: 1em; padding: 6px 0; text-align: left; }
  .timeline-time { align-items: center; gap: 4px; }
  .eta-pill, .eta-mile { writing-mode: vertical-rl; text-orientation: mixed; }
  .timeline-layer { writing-mode: vertical-rl; text-orientation: mixed; padding: 6px 2px; max-height: 120px; }
  .road-start-cap, .road-rejoin-cap, .road-segment { margin-left: 34px; }
}
@media print {
  body { padding: 0; }
  .diagram-toolbar, .route-switcher, .lane-back-btn { display: none; }
  .roads-board { display: block; }
  .road-lane[data-focused="false"] { display: block; }
  .road-lane[data-focused="false"] > .lane-rail { display: none; }
  .road-lane[data-focused="false"] > .lane-expanded { display: block; margin-top: 20px; }
  .item-chip { background: transparent; border: none; padding: 0; color: inherit; }
  .diagram-viewport { overflow: visible; height: auto !important; border: none; background: transparent; }
  .diagram-stage { transform: none !important; width: 100%; }
  .diagram-stage svg { width: 100%; height: auto; }
  .card { break-inside: avoid; }
  h2, h3 { break-after: avoid; }
}
`

const DIAGRAM_SCRIPT = `
(function () {
  var viewport = document.querySelector('[data-diagram-viewport]');
  var stage = document.querySelector('[data-diagram-stage]');
  var zoomLabel = document.querySelector('[data-diagram-zoom]');
  if (!viewport || !stage) return;
  var svg = stage.querySelector('svg');
  var svgW = svg ? Number(svg.getAttribute('width')) || 920 : 920;
  var svgH = svg ? Number(svg.getAttribute('height')) || 0 : 0;
  var fitScale = 1;
  var scale = 1;
  var tx = 0;
  var ty = 0;

  function apply() {
    stage.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
    if (svgH > 0) viewport.style.height = Math.ceil(svgH * scale) + 'px';
    if (zoomLabel) zoomLabel.textContent = Math.round(scale * 100) + '%';
  }

  function narrowScreen() {
    return window.matchMedia('(max-width: 640px)').matches;
  }

  function fitToViewport() {
    var w = viewport.clientWidth;
    if (!(w > 0)) return;
    if (narrowScreen()) {
      // Fitting a wide trip to the phone makes the extra roads a sliver.
      // Scroll the full-size diagram instead.
      fitScale = 1;
      scale = 1;
      tx = 0;
      ty = 0;
      stage.style.transform = 'none';
      viewport.style.height = '';
      if (zoomLabel) zoomLabel.textContent = '100%';
      return;
    }
    viewport.style.height = '';
    fitScale = Math.min(1, w / svgW);
    scale = fitScale;
    tx = 0;
    ty = 0;
    apply();
  }

  function zoomBy(factor, cx, cy) {
    var next = Math.max(0.35, Math.min(3.5, scale * factor));
    var ratio = next / scale;
    tx = cx - (cx - tx) * ratio;
    ty = cy - (cy - ty) * ratio;
    scale = next;
    apply();
  }

  document.querySelectorAll('[data-diagram-action]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var action = btn.getAttribute('data-diagram-action');
      var cx = viewport.clientWidth / 2;
      var cy = viewport.clientHeight / 2;
      if (action === 'zoom-in') zoomBy(1.25, cx, cy);
      else if (action === 'zoom-out') zoomBy(0.8, cx, cy);
      else if (action === 'reset') fitToViewport();
    });
  });

  viewport.addEventListener('wheel', function (e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    var rect = viewport.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.15 : 0.87, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  var dragging = false;
  var pending = null;
  var startX = 0;
  var startY = 0;
  function beginDrag(e) {
    dragging = true;
    pending = null;
    viewport.classList.add('is-panning');
    try { viewport.setPointerCapture(e.pointerId); } catch (_) {}
  }
  viewport.addEventListener('pointerdown', function (e) {
    if (narrowScreen()) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target && e.target.closest && e.target.closest('a')) return;
    startX = e.clientX - tx;
    startY = e.clientY - ty;
    if (e.pointerType === 'touch') {
      pending = { id: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }
    beginDrag(e);
  });
  viewport.addEventListener('pointermove', function (e) {
    if (pending && pending.id === e.pointerId) {
      var dx = e.clientX - pending.x;
      var dy = e.clientY - pending.y;
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) { pending = null; return; }
      beginDrag(e);
    }
    if (!dragging) return;
    tx = e.clientX - startX;
    ty = e.clientY - startY;
    apply();
  });
  function stopDrag() {
    dragging = false;
    pending = null;
    viewport.classList.remove('is-panning');
  }
  viewport.addEventListener('pointerup', stopDrag);
  viewport.addEventListener('pointercancel', stopDrag);

  fitToViewport();
  window.addEventListener('resize', fitToViewport);
  window.addEventListener('load', fitToViewport);
})();

(function () {
  var dataEl = document.getElementById('item-catalog-data');
  var modal = document.querySelector('[data-item-modal]');
  if (!dataEl || !modal) return;
  var catalog = {};
  try { catalog = JSON.parse(dataEl.textContent || '{}'); } catch (_) {}
  var titleEl = modal.querySelector('[data-item-title]');
  var metaEl = modal.querySelector('[data-item-meta]');
  var descEl = modal.querySelector('[data-item-desc]');
  var noteEl = modal.querySelector('[data-item-note]');
  var closeBtn = modal.querySelector('[data-item-close]');

  function openItem(id, fallbackName) {
    var info = catalog[id] || { name: fallbackName || id };
    if (titleEl) titleEl.textContent = (info.icon ? info.icon + ' ' : '') + (info.name || id);
    if (metaEl) {
      var parts = [id];
      if (typeof info.coinValue === 'number') parts.push('base ' + info.coinValue + ' coins');
      metaEl.textContent = parts.join(' · ');
    }
    if (descEl) descEl.textContent = info.description || 'No description available.';
    if (noteEl) {
      noteEl.textContent = info.note || '';
      noteEl.style.display = info.note ? 'block' : 'none';
    }
    if (typeof modal.showModal === 'function') modal.showModal();
    else modal.setAttribute('open', '');
  }

  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-item-id]') : null;
    if (!btn) return;
    openItem(btn.getAttribute('data-item-id'), btn.textContent);
  });
  if (closeBtn) closeBtn.addEventListener('click', function () { modal.close ? modal.close() : modal.removeAttribute('open'); });
  modal.addEventListener('click', function (e) {
    if (e.target === modal) modal.close ? modal.close() : modal.removeAttribute('open');
  });
})();

(function () {
  var cachedMainHeight = 0;
  var cachedForkOffsets = {};
  var focusedRoute = 'main';
  var returnShift = 0;

  function alignRails() {
    var board = document.querySelector('[data-roads-board]');
    var mainLane = document.querySelector('[data-road-lane="main"]');
    if (!board || !mainLane) return;
    var mainFocused = mainLane.getAttribute('data-focused') === 'true';
    var rails = document.querySelectorAll('.lane-rail[data-fork-mile]');
    var mainRail = mainLane.querySelector('.lane-rail');

    if (!mainFocused) {
      board.style.minHeight = '';
      document.querySelectorAll('.lane-expanded').forEach(function (el) { el.style.marginTop = ''; });
      var focusedLane = board.querySelector('[data-road-lane][data-focused="true"]');
      var focusedId = focusedLane ? focusedLane.getAttribute('data-road-lane') : null;
      var offset = focusedId ? cachedForkOffsets[focusedId] : undefined;
      if (mainRail && cachedMainHeight > 0) {
        var shift = typeof offset === 'number' ? Math.max(0, offset - 48) : 0;
        returnShift = shift;
        mainRail.style.position = 'absolute';
        mainRail.style.top = (-shift) + 'px';
        mainRail.style.left = '2px';
        mainRail.style.height = cachedMainHeight + 'px';
        mainRail.style.marginTop = '0px';
      }
      return;
    }

    board.style.minHeight = '';
    document.querySelectorAll('.lane-expanded').forEach(function (el) { el.style.marginTop = ''; });
    if (mainRail) {
      mainRail.style.position = '';
      mainRail.style.top = '';
      mainRail.style.left = '';
      mainRail.style.height = '';
      mainRail.style.marginTop = '';
    }

    var spine = mainLane.querySelector('[data-road-spine="main"]');
    if (!spine) return;
    cachedMainHeight = Math.round(mainLane.getBoundingClientRect().height);
    var boardTop = board.getBoundingClientRect().top;
    var anchors = Array.prototype.slice.call(spine.querySelectorAll('[data-mile]')).map(function (el) {
      var rect = el.getBoundingClientRect();
      return {
        mile: Number(el.getAttribute('data-mile')),
        y: rect.top - boardTop + rect.height / 2
      };
    }).sort(function (a, b) { return a.mile - b.mile; });
    if (anchors.length < 2) return;

    function yForMile(mile) {
      if (mile <= anchors[0].mile) return anchors[0].y;
      var last = anchors[anchors.length - 1];
      if (mile >= last.mile) return last.y;
      for (var i = 0; i < anchors.length - 1; i++) {
        var a = anchors[i];
        var b = anchors[i + 1];
        if (mile >= a.mile && mile <= b.mile) {
          var span = b.mile - a.mile;
          var t = span > 0 ? (mile - a.mile) / span : 0;
          return a.y + (b.y - a.y) * t;
        }
      }
      return last.y;
    }

    var bottomY = anchors[anchors.length - 1].y;
    rails.forEach(function (rail) {
      var routeId = rail.getAttribute('data-focus-route');
      var startMile = Number(rail.getAttribute('data-fork-mile'));
      var rejoinAttr = rail.getAttribute('data-rejoin-mile');
      var startY = yForMile(startMile);
      var endY = rejoinAttr !== null ? yForMile(Number(rejoinAttr)) : bottomY;
      var offset = Math.max(0, Math.round(startY));
      if (routeId) cachedForkOffsets[routeId] = offset;
      rail.style.top = offset + 'px';
      rail.style.height = Math.max(110, Math.round(endY - startY)) + 'px';
    });
  }

  function focusRoute(routeId) {
    if (!routeId || routeId === focusedRoute) return;
    var previous = focusedRoute;
    if (cachedMainHeight === 0) alignRails();
    focusedRoute = routeId;
    document.querySelectorAll('[data-road-lane]').forEach(function (lane) {
      lane.setAttribute('data-focused', lane.getAttribute('data-road-lane') === routeId ? 'true' : 'false');
    });
    document.querySelectorAll('.route-tab[data-focus-route]').forEach(function (tab) {
      tab.setAttribute('data-active', tab.getAttribute('data-focus-route') === routeId ? 'true' : 'false');
    });
    alignRails();
    if (routeId === 'main' && previous !== 'main' && returnShift > 0) {
      var shift = returnShift;
      returnShift = 0;
      window.scrollTo(0, window.scrollY + shift);
    }
  }

  document.addEventListener('click', function (e) {
    var target = e.target && e.target.closest ? e.target.closest('[data-focus-route]') : null;
    if (target) {
      focusRoute(target.getAttribute('data-focus-route'));
      return;
    }
    var pin = e.target && e.target.closest ? e.target.closest('a.diagram-pin') : null;
    if (pin) {
      var href = pin.getAttribute('href');
      if (href && href.charAt(0) === '#') {
        var card = document.getElementById(href.slice(1));
        var lane = card && card.closest ? card.closest('[data-road-lane]') : null;
        if (lane) focusRoute(lane.getAttribute('data-road-lane'));
      }
    }
  });

  document.querySelectorAll('details.collapsible').forEach(function (el) {
    el.addEventListener('toggle', function () { requestAnimationFrame(alignRails); });
  });
  var mainSpine = document.querySelector('[data-road-spine="main"]');
  if (mainSpine && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(function () { alignRails(); }).observe(mainSpine);
  }
  window.addEventListener('resize', alignRails);
  window.addEventListener('load', alignRails);
  requestAnimationFrame(alignRails);
})();
`

export function renderTripOverviewHtml(
  map: TripMap,
  offerNames: ReadonlyMap<string, string | OverviewItemInfo>,
  warnings?: readonly TripMapIssue[],
): string {
  const { rows, scale } = trackLayout(map)
  const outline = describeTripFlow(map)
  const fuel = projectFuel(map, 1)
  const arrivals = siteArrivalEstimates(map, 0)
  const eventArrivals = eventArrivalEstimates(map, 0)
  const dir = buildItemDirectory(map, offerNames)
  const warningList = (warnings ?? lintTripMap(map)).filter((i) => i.severity === "warning")
  const catalogObj = Object.fromEntries(dir.entries())

  const checksSection =
    warningList.length > 0
      ? `<section>
      <h2>Checks</h2>
      <ul class="checks-list">
        ${warningList.map((w) => `<li><strong>${esc(w.code)}:</strong> ${esc(w.message)}</li>`).join("\n        ")}
      </ul>
    </section>`
      : ""

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(map.title)} — Trip overview</title>
  <style>${STYLES}</style>
</head>
<body>
  <main>
    <header class="masthead">
      <h1>${esc(map.title)}</h1>
      <div class="muted">${esc(map.id)} · rev ${map.revision}</div>
      <div class="stats">
        <span><strong>Drive:</strong> ${round1(map.route.driveMinutes)} min</span>
        <span><strong>Base speed:</strong> ${map.route.baseMph} mph (${round1(routeMiles(map.route))} mi)</span>
        <span><strong>Fuel:</strong> ${map.route.tanksPerTrip} tanks/trip</span>
        <span><strong>Default park:</strong> ${round1(map.tuning.parkMinutes)} min</span>
        <span><strong>Skip poll:</strong> default ${esc(map.tuning.skipPoll.default)}, lead ${round1(map.tuning.skipPoll.leadMinutes)} min</span>
      </div>
    </header>

    <section>
      <h2>Route diagram</h2>
      ${renderRouteDiagram(map, rows, scale, arrivals, fuel)}
    </section>

    <section>
      <h2>How it forks</h2>
      ${renderFlowSection(outline, dir)}
    </section>

    <section class="roads-section">
      ${renderRoadsSection(map, rows, dir, arrivals, eventArrivals, outline)}
    </section>

    ${checksSection}
  </main>
  <dialog class="item-modal" data-item-modal>
    <div class="item-modal-body">
      <div class="item-modal-head">
        <h3 class="item-modal-title" data-item-title></h3>
        <button type="button" class="item-modal-close" data-item-close>Close</button>
      </div>
      <div class="item-modal-meta" data-item-meta></div>
      <p class="item-modal-desc" data-item-desc></p>
      <p class="item-modal-note" data-item-note></p>
    </div>
  </dialog>
  <script type="application/json" id="item-catalog-data">${safeJsonForScript(catalogObj)}</script>
  <script>${DIAGRAM_SCRIPT}</script>
</body>
</html>
`
}

export function downloadTripOverview(filename: string, html: string): void {
  downloadText(filename, html, "text/html")
}
