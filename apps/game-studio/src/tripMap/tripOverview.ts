import {
  describeCondition,
  describeTripFlow,
  eventTrigger,
  lintTripMap,
  MAIN_ROUTE_ID,
  roadTripItemId,
  routeMiles,
  siteRoute,
  tripKeyItemDefinitionId,
  tripMapItemShortId,
  type EventResolution,
  type TripEvent,
  type TripFlowOutline,
  type TripMap,
  type TripMapIssue,
  type TripOutcome,
  type TripSite,
} from "@repo/road-trip-map"
import { trackLayout, type TrackRow } from "./branchesDraft"
import { projectFuel, siteArrivalEstimates, type FuelProjection } from "./tripMapDraft"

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

function describeOutcomeHtml(
  map: TripMap,
  outcome: TripOutcome,
  dir: ItemDirectory,
): string {
  const keyName = (id: string) => keyDisplayName(map, id)
  let body: string
  switch (outcome.kind) {
    case "unlock":
      body = `Unlock layer ${esc(layerDisplayName(map, outcome.layer))}`
      break
    case "lock":
      body = `Lock layer ${esc(layerDisplayName(map, outcome.layer))}`
      break
    case "divert":
      body = `Divert to ${esc(routeDisplayName(map, outcome.route))}`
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
      const chip = renderItemChip(outcome.item, dir)
      const qty = outcome.qty > 1 ? `${outcome.qty}× ` : ""
      const recipient = outcome.to === "everyone" ? "everyone online" : "one random traveler"
      body = `Give ${esc(qty)}${chip} to ${esc(recipient)}`
      break
    }
  }
  if (outcome.when) {
    return `If ${esc(describeCondition(outcome.when, keyName))}: ${body}`
  }
  return body
}

type DiagramMarker = {
  kind: "site" | "event"
  id: string
  x: number
  mile: number
  icon: string
  name: string
  layer?: string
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

function renderRouteDiagram(
  map: TripMap,
  rows: TrackRow[],
  scale: number,
  arrivals: ReadonlyMap<string, number>,
): string {
  const padLeft = 155
  const padRight = 44
  const padTop = 34
  const rowHeight = 76
  const trackWidth = Math.max(760, Math.min(2400, Math.round(scale * 14)))
  const width = padLeft + trackWidth + padRight
  const height = padTop + rows.length * rowHeight + 24

  const xOf = (mile: number) => padLeft + (mile / scale) * trackWidth
  const yOf = (rowIndex: number) => padTop + rowIndex * rowHeight + 26
  const rowIndexById = new Map(rows.map((r, i) => [r.route, i]))
  const altById = new Map((map.routes ?? []).map((r) => [r.id, r]))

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
      ...map.sites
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
      ...(map.events ?? [])
        .filter((e) => eventTrigger(e) === "mile" && e.mile !== undefined && siteRoute(e) === row.route)
        .map((e) => ({
          kind: "event" as const,
          id: e.id,
          x: xOf(row.x + e.mile!),
          mile: e.mile!,
          icon: e.icon,
          name: e.name,
          ...(e.layer ? { layer: e.layer } : {}),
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
        const tip = `${m.icon} ${m.name} (mi ${round1(m.mile)}${m.arrivalText ? `, ${m.arrivalText}` : ""}${layerTag})`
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
            `<a href="#${esc(anchorId)}" class="diagram-pin"><title>${esc(tip)}</title><polygon points="${cx.toFixed(1)},${(y - 6).toFixed(1)} ${(cx - 5.5).toFixed(1)},${(y + 5).toFixed(1)} ${(cx + 5.5).toFixed(1)},${(y + 5).toFixed(1)}" fill="#fef2f2" stroke="${stroke}" stroke-width="1.5"${dash} /><text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="9.5" fill="#991b1b">${esc(m.icon)} ${esc(m.name)}</text></a>`,
          )
        }
      } else {
        const hasGated = cluster.items.some((m) => Boolean(m.layer))
        const first = cluster.items[0]!
        const anchorId = first.kind === "site" ? `site-${first.id}` : `event-${first.id}`
        const tip = cluster.items
          .map(
            (m) =>
              `${m.icon} ${m.name} (mi ${round1(m.mile)}${m.arrivalText ? `, ${m.arrivalText}` : ""}${m.layer ? ` [${layerDisplayName(map, m.layer)}]` : ""})`,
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
      <svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Trip route diagram">
        ${connectors.join("\n        ")}
        ${roads.join("\n        ")}
        ${pins.join("\n        ")}
      </svg>
    </div>
  </div>
  <figcaption class="legend">
    <span><i class="swatch swatch-main"></i> Main road</span>
    <span><i class="swatch swatch-vote"></i> Vote fork</span>
    <span><i class="swatch swatch-outcome"></i> Outcome / divert fork</span>
    <span><i class="swatch swatch-layer"></i> Layer-gated</span>
    <span>▲ Mile event</span>
    <span><span class="legend-cluster">N</span> Consolidated stops</span>
  </figcaption>
</figure>`
}

function renderFuelCurve(map: TripMap, fuel: FuelProjection): string {
  const miles = routeMiles(map.route)
  const chartW = 800
  const chartH = 90
  const padX = 16
  const padTop = 22
  const padBottom = 14
  const plotW = chartW - padX * 2
  const plotH = chartH - padTop - padBottom

  const x = (mile: number) => padX + (miles > 0 ? (mile / miles) * plotW : 0)
  const y = (gallons: number) =>
    padTop + (fuel.tankGallons > 0 ? plotH - (gallons / fuel.tankGallons) * plotH : plotH)
  const lowY = padTop + plotH - fuel.lowPct * plotH
  const points = fuel.points.map((p) => `${x(p.mile).toFixed(1)},${y(p.gallons).toFixed(1)}`).join(" ")

  const stopMarks = fuel.stops
    .map((stop) => {
      const sx = x(stop.mile).toFixed(1)
      const label = stop.stops ? `⛽ ${stop.name}` : `· ${stop.name}`
      const fill = stop.stops ? "#111827" : "#6b7280"
      return `<line x1="${sx}" y1="${padTop}" x2="${sx}" y2="${padTop + plotH}" stroke="#d1d5db" stroke-width="1" stroke-dasharray="2 2" />
    <text x="${sx}" y="14" text-anchor="middle" font-size="10" fill="${fill}">${esc(label)}</text>`
    })
    .join("\n    ")

  const dryLine =
    fuel.emptyAtMile !== null
      ? `<line x1="${x(fuel.emptyAtMile).toFixed(1)}" y1="${padTop}" x2="${x(fuel.emptyAtMile).toFixed(1)}" y2="${padTop + plotH}" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 3" />`
      : ""

  const statusText =
    fuel.emptyAtMile !== null
      ? `Runs dry at mile ${fuel.emptyAtMile.toFixed(1)}`
      : fuel.lowAtMile !== null
        ? `Low at mile ${fuel.lowAtMile.toFixed(1)}`
        : "Never low"
  const statusClass = fuel.emptyAtMile !== null ? "status-danger" : "status-muted"

  return `<figure class="fuel-chart">
  <svg viewBox="0 0 ${chartW} ${chartH}" width="100%" role="img" aria-label="Gas along the main road if nobody votes">
    <rect x="${padX}" y="${padTop}" width="${plotW}" height="${plotH}" fill="#f9fafb" stroke="#e5e7eb" />
    <rect x="${padX}" y="${lowY.toFixed(1)}" width="${plotW}" height="${(padTop + plotH - lowY).toFixed(1)}" fill="#ffedd5" />
    ${stopMarks}
    <polyline points="${points}" fill="none" stroke="#16a34a" stroke-width="2.5" />
    ${dryLine}
  </svg>
  <figcaption class="fuel-caption">
    <span>Gas on the main road if nobody votes (nothing unlocked)</span>
    <span class="${statusClass}">${esc(statusText)}</span>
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
        const entryText =
          route.entry.kind === "vote"
            ? `The room votes${route.entry.mystery ? " (mystery)" : ""}; no votes = ${route.entry.default === "take" ? "take it" : "stay"}.`
            : route.divertedBy.length > 0
              ? `Taken when diverted by ${route.divertedBy.join(", ")}.`
              : "Nothing diverts to it yet."
        const layerText = route.layer ? ` Exists only while ${route.layer} is unlocked.` : ""
        return `<div class="flow-item">
          <div class="flow-title">${esc(route.icon ?? "🛣️")} ${esc(route.name)} · ${round1(route.miles)} mi</div>
          <div class="muted">Forks off ${esc(routeProseName(outline, route.from.route))} at mile ${round1(route.from.mile)}; ${esc(endText)}.</div>
          <div class="muted">${esc(entryText)}${esc(layerText)}</div>
        </div>`
      })
      .join("\n")
    blocks.push(`<div class="flow-group"><h3>Alternate routes</h3>${items}</div>`)
  }

  if (outline.layers.length > 0) {
    const items = outline.layers
      .map((layer) => {
        const unlockers = [...layer.unlockedBy, ...layer.maps].join(", ") || "nothing (it never appears)"
        const lockText = layer.lockedBy.length > 0 ? `; locked by ${layer.lockedBy.join(", ")}` : ""
        const contents =
          [...layer.sites, ...layer.events, ...layer.forks.map((f) => `${f} fork`)].join(", ") || "Empty."
        return `<div class="flow-item">
          <div class="flow-title">${esc(layer.icon)} ${esc(layer.name)}</div>
          <div class="muted">Unlocked by ${esc(unlockers)}${esc(lockText)}.</div>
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
          <div class="muted">Given by ${esc(key.givenBy.join(", ") || "nothing")}; taken by ${esc(key.takenBy.join(", ") || "nothing")}; sold at ${esc(key.soldAt.join(", ") || "no site")}; read by ${esc(key.readBy.join(", ") || "nothing")}.</div>
        </div>`,
      )
      .join("\n")
    blocks.push(`<div class="flow-group"><h3>Key items</h3>${items}</div>`)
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
    <table>
      <thead><tr><th>Path</th><th class="num">Miles</th><th class="num">Minutes</th><th>Fuel</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${cappedNote}
  </div>`)

  return blocks.join("\n")
}

function renderSiteCard(
  map: TripMap,
  site: TripSite,
  dir: ItemDirectory,
  arrivalMs: number | undefined,
): string {
  const keyName = (id: string) => keyDisplayName(map, id)
  const badges: string[] = []
  badges.push(`mile ${round1(site.mile)}`)
  if (arrivalMs !== undefined) {
    badges.push(`ETA ${formatArrivalMinutes(arrivalMs)}`)
  }
  badges.push(routeDisplayName(map, siteRoute(site)))
  if (site.role === "destination") badges.push("Destination")
  else if (site.mandatory) badges.push("Mandatory")
  else badges.push("Optional")
  if (site.secret === false) badges.push("Visible ahead (?)")
  if (site.layer) badges.push(`Layer: ${layerDisplayName(map, site.layer)}`)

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

  parts.push(`<div class="badges">${badges.map((b) => `<span class="badge">${esc(b)}</span>`).join("")}</div>`)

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

  // Arrival narrative + cases
  if (site.narrative || (site.narrativeCases && site.narrativeCases.length > 0)) {
    const lines: string[] = []
    if (site.narrative) {
      lines.push(`<p class="prose">${esc(site.narrative)}</p>`)
    }
    for (const c of site.narrativeCases ?? []) {
      lines.push(
        `<p class="prose"><strong>If ${esc(describeCondition(c.when, keyName))}:</strong> ${esc(c.text)}</p>`,
      )
    }
    parts.push(`<div class="sub"><h5>Arrival narrative</h5>${lines.join("")}</div>`)
  }

  // Departure narrative + cases
  if (site.departNarrative || (site.departNarrativeCases && site.departNarrativeCases.length > 0)) {
    const lines: string[] = []
    if (site.departNarrative) {
      lines.push(`<p class="prose">${esc(site.departNarrative)}</p>`)
    }
    for (const c of site.departNarrativeCases ?? []) {
      lines.push(
        `<p class="prose"><strong>If ${esc(describeCondition(c.when, keyName))}:</strong> ${esc(c.text)}</p>`,
      )
    }
    parts.push(`<div class="sub"><h5>Departure narrative</h5>${lines.join("")}</div>`)
  }

  // Sounds mention only
  if (site.narrativeSounds && site.narrativeSounds.length > 0) {
    const triggers = Array.from(new Set(site.narrativeSounds.map((s) => s.trigger)))
    parts.push(
      `<div class="meta-line"><strong>Audio:</strong> plays a sound on ${esc(triggers.join(" and "))}</div>`,
    )
  }

  if (site.lore) {
    parts.push(`<div class="sub"><h5>Lore</h5><p class="prose">${esc(site.lore)}</p></div>`)
  }

  // Shop
  if (site.shop) {
    const shopMeta: string[] = []
    if (site.shop.title) shopMeta.push(`Title: ${site.shop.title}`)
    if (site.shop.buybackRate !== undefined) {
      shopMeta.push(`Buyback: ${Math.round(site.shop.buybackRate * 100)}%`)
    }
    if (site.shop.sample) {
      shopMeta.push(`Sample: ${site.shop.sample.count} picks (${site.shop.sample.weights} weights)`)
    } else if (site.shop.offers && site.shop.offers.length > 0) {
      shopMeta.push("Shelf: all offers shown")
    }
    const shopParts: string[] = []
    if (shopMeta.length > 0) {
      shopParts.push(`<div class="muted">${esc(shopMeta.join(" · "))}</div>`)
    }
    if (site.shop.openingMessage) {
      shopParts.push(`<p class="prose"><em>"${esc(site.shop.openingMessage)}"</em></p>`)
    }
    if (site.shop.offers && site.shop.offers.length > 0) {
      const offerItems = site.shop.offers
        .map((offer) => {
          const chip = renderItemChip(offer.definitionId, dir)
          const price = offer.basePrice !== undefined ? `${offer.basePrice} coins` : "catalog price"
          const stock = offer.stock !== undefined ? ` · stock ${offer.stock}` : ""
          const when = offer.when ? ` · if ${describeCondition(offer.when, keyName)}` : ""
          return `<li>${chip} (${esc(price)}${esc(stock)}${esc(when)})</li>`
        })
        .join("")
      shopParts.push(`<ul>${offerItems}</ul>`)
    }
    parts.push(`<div class="sub"><h5>Shop</h5>${shopParts.join("")}</div>`)
  }

  // Services
  if (site.services) {
    const svcLines: string[] = []
    if (site.services.gas) {
      svcLines.push(`<li><strong>Gas:</strong> ${site.services.gas.pricePerGallon} coins/gal (base)</li>`)
    }
    if (site.services.mechanic) {
      svcLines.push(`<li><strong>Mechanic:</strong> tow destination for engine repairs</li>`)
    }
    if (site.services.physicalMedia) {
      const pm = site.services.physicalMedia
      if (pm.library) {
        const fmts = pm.library.formats?.join(", ") || "all formats"
        const genres = pm.library.genres?.join(", ") || "all genres"
        svcLines.push(`<li><strong>Record library:</strong> ${esc(fmts)} · ${esc(genres)}</li>`)
      }
      if ("picks" in pm && pm.picks && pm.picks.length > 0) {
        const pickItems = pm.picks
          .map((p) => {
            const meta = [p.year ? String(p.year) : null, p.format ?? null].filter(Boolean).join(", ")
            const lore = p.lore ? ` — ${p.lore}` : ""
            return `<li>${esc(p.artist)} — <em>${esc(p.title)}</em>${meta ? ` (${esc(meta)})` : ""}${esc(lore)}</li>`
          })
          .join("")
        svcLines.push(`<li><strong>Record picks:</strong><ul>${pickItems}</ul></li>`)
      }
    }
    if (svcLines.length > 0) {
      parts.push(`<div class="sub"><h5>Services</h5><ul>${svcLines.join("")}</ul></div>`)
    }
  }

  // Outcomes
  if (site.onVisit && site.onVisit.length > 0) {
    const items = site.onVisit
      .map((o) => `<li>${describeOutcomeHtml(map, o, dir)}</li>`)
      .join("")
    parts.push(`<div class="sub"><h5>On visit</h5><ul>${items}</ul></div>`)
  }
  if (site.onDepart && site.onDepart.length > 0) {
    const items = site.onDepart
      .map((o) => `<li>${describeOutcomeHtml(map, o, dir)}</li>`)
      .join("")
    parts.push(`<div class="sub"><h5>On departure</h5><ul>${items}</ul></div>`)
  }

  return `<article id="site-${esc(site.id)}" class="card site-card">${parts.join("\n")}</article>`
}

function renderResolutionStep(
  map: TripMap,
  step: EventResolution,
  dir: ItemDirectory,
): string {
  switch (step.kind) {
    case "item": {
      const items = step.items
        ? step.items.map((id) => renderItemChip(id, dir)).join(", ")
        : esc("family consumables")
      const win = step.windowMinutes ? ` (${round1(step.windowMinutes)} min window)` : ""
      const label = step.label ? ` — ${step.label}` : ""
      return `<li><strong>Item:</strong> ${items}${esc(win)}${esc(label)}</li>`
    }
    case "fund": {
      const cost = step.baseCost !== undefined ? `${step.baseCost} coins` : "default cost"
      const provider = step.provider ? ` via ${step.provider}` : ""
      const waivable = step.waivable === false ? " (not waivable)" : ""
      return `<li><strong>Fund (${esc(step.purpose)}):</strong> ${esc(cost)}${esc(provider)}${esc(waivable)}</li>`
    }
    case "wait": {
      const label = step.label ? ` — ${step.label}` : ""
      const status = step.status ? ` [status: ${step.status}]` : ""
      return `<li><strong>Wait ${round1(step.minutes)} min</strong>${esc(label)}${esc(status)}</li>`
    }
    case "tow": {
      const bits = [
        step.towCost !== undefined ? `tow ${step.towCost} coins` : null,
        step.towWaitMinutes !== undefined ? `wait ${round1(step.towWaitMinutes)} min` : null,
        step.repairCost !== undefined ? `repair ${step.repairCost} coins` : null,
        step.repairMinutes !== undefined ? `repair ${round1(step.repairMinutes)} min` : null,
      ].filter(Boolean)
      return `<li><strong>Tow to nearest Mechanic</strong>${bits.length > 0 ? ` (${esc(bits.join(", "))})` : ""}</li>`
    }
    case "refuel": {
      const bits = [
        step.fee !== undefined ? `fee ${step.fee} coins` : null,
        step.pricePerGallon !== undefined ? `${step.pricePerGallon} coins/gal` : null,
        step.waitMinutes !== undefined ? `wait ${round1(step.waitMinutes)} min` : null,
        step.status ? `status: ${step.status}` : null,
      ].filter(Boolean)
      return `<li><strong>Fuel delivery</strong>${bits.length > 0 ? ` (${esc(bits.join(", "))})` : ""}</li>`
    }
    case "choice": {
      const opts = step.options
        .map((opt) => {
          const isDefault = opt.id === step.default ? " (default)" : ""
          const narr = opt.narrative ? `<div class="prose">"${esc(opt.narrative)}"</div>` : ""
          const outs =
            opt.outcomes.length > 0
              ? `<ul>${opt.outcomes.map((o) => `<li>${describeOutcomeHtml(map, o, dir)}</li>`).join("")}</ul>`
              : ""
          return `<li><strong>${esc(opt.label)}</strong>${esc(isDefault)}${narr}${outs}</li>`
        })
        .join("")
      return `<li><strong>Choice poll:</strong> "${esc(step.question)}"${step.seconds ? ` (${step.seconds}s)` : ""}<ul>${opts}</ul></li>`
    }
  }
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
  if (event.family && event.family !== "none") badges.push(`Family: ${event.family}`)
  if (event.effect) {
    if (event.effect.kind === "stop") badges.push("Effect: stop")
    else badges.push(`Effect: slow ×${event.effect.factor}${event.durationMinutes ? ` (${round1(event.durationMinutes)} min)` : ""}`)
  } else {
    badges.push("Effect: narrative only")
  }
  if (event.layer) badges.push(`Layer: ${layerDisplayName(map, event.layer)}`)

  const parts: string[] = []
  parts.push(`<div class="card-header">
    <h4>${esc(event.icon)} ${esc(event.name)} <span class="id-tag">${esc(event.id)}</span></h4>
    <div class="badges">${badges.map((b) => `<span class="badge">${esc(b)}</span>`).join("")}</div>
  </div>`)

  if (event.narrative) {
    parts.push(`<div class="sub"><h5>Start narrative</h5><p class="prose">${esc(event.narrative)}</p></div>`)
  }
  if (event.clearedNarrative) {
    parts.push(`<div class="sub"><h5>Cleared narrative</h5><p class="prose">${esc(event.clearedNarrative)}</p></div>`)
  }
  if (event.beats && event.beats.length > 0) {
    const items = event.beats
      .map((b) => `<li><strong>+${round1(b.atMinutes)} min:</strong> ${esc(b.narrative)}</li>`)
      .join("")
    parts.push(`<div class="sub"><h5>Beats</h5><ul>${items}</ul></div>`)
  }
  if (event.outcomes && event.outcomes.length > 0) {
    const items = event.outcomes
      .map((o) => `<li>${describeOutcomeHtml(map, o, dir)}</li>`)
      .join("")
    parts.push(`<div class="sub"><h5>Outcomes</h5><ul>${items}</ul></div>`)
  }
  if (event.resolution && event.resolution.length > 0) {
    const items = event.resolution.map((step) => renderResolutionStep(map, step, dir)).join("")
    parts.push(`<div class="sub"><h5>Resolution</h5><ol>${items}</ol></div>`)
  }

  return `<article id="event-${esc(event.id)}" class="card event-card">${parts.join("\n")}</article>`
}

function renderRoadsSection(
  map: TripMap,
  rows: TrackRow[],
  dir: ItemDirectory,
  arrivals: ReadonlyMap<string, number>,
): string {
  const sections: string[] = []

  for (const row of rows) {
    type RoadEntry =
      | { kind: "site"; mile: number; site: TripSite }
      | { kind: "event"; mile: number; event: TripEvent }

    const entries: RoadEntry[] = [
      ...map.sites
        .filter((s) => siteRoute(s) === row.route)
        .map((site) => ({ kind: "site" as const, mile: site.mile, site })),
      ...(map.events ?? [])
        .filter((e) => eventTrigger(e) === "mile" && e.mile !== undefined && siteRoute(e) === row.route)
        .map((event) => ({ kind: "event" as const, mile: event.mile!, event })),
    ].sort((a, b) => a.mile - b.mile)

    const cards =
      entries.length > 0
        ? entries
            .map((entry) =>
              entry.kind === "site"
                ? renderSiteCard(map, entry.site, dir, arrivals.get(entry.site.id))
                : renderEventCard(map, entry.event, dir),
            )
            .join("\n")
        : `<p class="muted">No sites or events on this road.</p>`

    sections.push(`<div class="road-group">
      <h3>${esc(routeDisplayName(map, row.route))} <span class="muted">(${round1(row.length)} mi)</span></h3>
      ${cards}
    </div>`)
  }

  const fuelEvents = (map.events ?? []).filter((e) => eventTrigger(e) === "fuel")
  if (fuelEvents.length > 0) {
    sections.push(`<div class="road-group">
      <h3>Fuel events</h3>
      ${fuelEvents.map((e) => renderEventCard(map, e, dir)).join("\n")}
    </div>`)
  }

  return sections.join("\n")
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
main { max-width: 960px; margin: 0 auto; }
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
.diagram, .fuel-chart { margin: 0; padding: 12px; border: 1px solid #e5e7eb; border-radius: 6px; background: #ffffff; }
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
.status-danger { color: #dc2626; font-weight: 600; }
.status-muted { color: #4b5563; }
.flow-group { margin-bottom: 14px; }
.flow-item { margin-bottom: 8px; }
.flow-title { font-weight: 600; font-size: 14px; }
.warn-note { color: #b45309; font-size: 13px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 6px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e5e7eb; }
th { background: #f9fafb; font-weight: 600; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.card { border: 1px solid #d1d5db; border-radius: 6px; padding: 14px 16px; margin-bottom: 14px; break-inside: avoid; }
.event-card { border-left: 4px solid #dc2626; }
.site-card { border-left: 4px solid #1f6f43; }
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
.site-img { max-width: 240px; max-height: 160px; border-radius: 4px; margin: 6px 0; display: block; object-fit: cover; }
.prose { font-size: 14px; white-space: pre-wrap; }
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
@media print {
  body { padding: 0; }
  .diagram-toolbar { display: none; }
  .item-chip { background: transparent; border: none; padding: 0; color: inherit; }
  .diagram-viewport { overflow: visible; border: none; background: transparent; }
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
  var fitScale = Math.min(1, viewport.clientWidth > 0 ? viewport.clientWidth / svgW : 1);
  var scale = fitScale;
  var tx = 0;
  var ty = 0;

  function apply() {
    stage.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
    if (zoomLabel) zoomLabel.textContent = Math.round(scale * 100) + '%';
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
      else if (action === 'reset') { scale = fitScale; tx = 0; ty = 0; apply(); }
    });
  });

  viewport.addEventListener('wheel', function (e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    var rect = viewport.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.15 : 0.87, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  var dragging = false;
  var startX = 0;
  var startY = 0;
  viewport.addEventListener('pointerdown', function (e) {
    if (e.target && e.target.closest && e.target.closest('a')) return;
    dragging = true;
    startX = e.clientX - tx;
    startY = e.clientY - ty;
    viewport.classList.add('is-panning');
    viewport.setPointerCapture(e.pointerId);
  });
  viewport.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    tx = e.clientX - startX;
    ty = e.clientY - startY;
    apply();
  });
  function stopDrag() {
    dragging = false;
    viewport.classList.remove('is-panning');
  }
  viewport.addEventListener('pointerup', stopDrag);
  viewport.addEventListener('pointercancel', stopDrag);

  apply();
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
      ${renderRouteDiagram(map, rows, scale, arrivals)}
    </section>

    <section>
      <h2>Fuel curve</h2>
      ${renderFuelCurve(map, fuel)}
    </section>

    <section>
      <h2>How it forks</h2>
      ${renderFlowSection(outline, dir)}
    </section>

    <section>
      <h2>Roads</h2>
      ${renderRoadsSection(map, rows, dir, arrivals)}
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
  const blob = new Blob([html], { type: "text/html;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
