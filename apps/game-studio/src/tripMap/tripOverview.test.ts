import { describe, expect, it } from "vitest"
import { mapSites,
  parseTripMap,
  SAMPLE_BRANCH_MAP,
  SAMPLE_TRIP_MAP,
  tripMapSchema,
  type TripMap,
} from "@repo/road-trip-map"
import { renderTripOverviewHtml } from "./tripOverview"

function mustParse(input: unknown): TripMap {
  const parsed = parseTripMap(input)
  if (!parsed.ok) {
    throw new Error(`Expected valid map: ${parsed.issues.map((i) => i.message).join("; ")}`)
  }
  return parsed.map
}

describe("renderTripOverviewHtml", () => {
  it("renders the branching sample with routes, layers, key items, narrative cases, and escaped HTML", () => {
    const map = mustParse(SAMPLE_BRANCH_MAP)
    const offerNames = new Map<string, string>([
      ["road-trip:map-local", "Local Map"],
      ["road-trip:trip-guide", "Trip Guide"],
    ])
    const html = renderTripOverviewHtml(map, offerNames)

    expect(html).toContain("Branching Run")
    expect(html).toContain("30 min")
    expect(html).toContain("Scenic Byway")
    expect(html).toContain("The room votes; no votes = stay.")
    expect(html).toContain("Detour")
    expect(html).toContain("Taken when diverted by Road closed (Take the detour).")
    expect(html).toContain("Unlock layer 🗺️ Local tips")
    expect(html).toContain("Trail Pass")
    expect(html).toContain("Local Map")
    expect(html).toContain("🔑 only if van has Trail Pass")
  })

  it("escapes HTML characters in authored narratives", () => {
    const raw = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(raw)[0]!.beats = [
      ...(mapSites(raw)[0]!.beats ?? []),
      { at: "arrival", narrative: "Watch out <script>alert(1)</script> & stay safe" },
    ]
    const map = mustParse(raw)
    const html = renderTripOverviewHtml(map, new Map())

    expect(html).not.toContain("<script>alert(1)</script>")
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; stay safe")
  })

  it("renders the sample map with Gas 'n' Go offers, fuel-curve SVG, and omits Checks when clean", () => {
    const map = mustParse(SAMPLE_TRIP_MAP)
    const offerNames = new Map<string, string>([
      ["road-trip:fix-a-flat", "Fix-a-Flat"],
      ["road-trip:aaa-card", "AAA Card"],
    ])
    const html = renderTripOverviewHtml(map, offerNames, [])

    expect(html).toContain("Fix-a-Flat")
    expect(html).toContain("AAA Card")
    expect(html).toContain('aria-label="Gas along the main road if nobody votes"')
    expect(html).toContain("Gas &#39;n&#39; Go")
    expect(html).toMatch(/Runs dry at mile |Low at mile |Never low/)
    expect(html).not.toContain("<h2>Checks</h2>")
    expect(html).not.toContain("data-route-switcher")
    expect(html).toContain('class="road-sign"')
    expect(html).toContain('data-diagram-action="zoom-in"')
    expect(html).toContain('class="eta-pill">~+')
  })

  it("consolidates closely spaced markers on long trips into a cluster badge", () => {
    const raw = structuredClone(SAMPLE_TRIP_MAP)
    raw.route.driveMinutes = 180
    raw.route.baseMph = 60
    raw.stops = [
      { kind: "site", id: "stop-a", name: "Stop A", description: "First", icon: "📍", mile: 10 },
      { kind: "site", id: "stop-b", name: "Stop B", description: "Second", icon: "📍", mile: 10.5 },
      { kind: "site", id: "dest", name: "Finish", description: "End", icon: "🏁", mile: 180, role: "destination" },
    ]
    const map = mustParse(raw)
    const html = renderTripOverviewHtml(map, new Map())

    expect(html).toContain("diagram-cluster")
    expect(html).toContain("2 stops")
    expect(html).toContain("Stop A")
    expect(html).toContain("Stop B")
  })

  it("renders tappable item chips with embedded descriptions for the item modal", () => {
    const map = mustParse(SAMPLE_TRIP_MAP)
    const offerInfo = new Map([
      [
        "road-trip:fix-a-flat",
        {
          name: "Fix-a-Flat",
          icon: "🛞",
          description: "Use during a blown tire to patch it on the spot.",
          coinValue: 25,
        },
      ],
    ])
    const html = renderTripOverviewHtml(map, offerInfo, [])

    expect(html).toContain('data-item-id="road-trip:fix-a-flat"')
    expect(html).toContain('data-item-modal')
    expect(html).toContain("Use during a blown tire to patch it on the spot.")
  })

  it("lays out roads as a vertical scroll with proportional segments, collapsed details, and focusable alternate rails", () => {
    const map = mustParse(SAMPLE_BRANCH_MAP)
    const html = renderTripOverviewHtml(map, new Map())

    expect(html).toContain('class="roads-board"')
    expect(html).toContain('class="road-segment"')
    expect(html).toContain('data-road-lane="main" data-focused="true"')
    expect(html).toContain('data-road-lane="scenic-byway" data-focused="false"')
    expect(html).toContain('class="route-switcher"')
    expect(html).toContain('class="route-tab" data-focus-route="main" data-active="true"')
    expect(html).toContain('class="route-tab" data-focus-route="scenic-byway" data-active="false"')
    expect(html).toContain('class="route-tab" data-focus-route="detour" data-active="false"')
    expect(html).toContain('data-focus-route="scenic-byway"')
    expect(html).toContain('<details class="collapsible"><summary>Shop')
    expect(html).toContain('<details class="collapsible"><summary>Services (Gas)</summary>')
    expect(html).toContain('id="fork-scenic-byway"')
    expect(html).toContain('id="fork-detour"')
    expect(html).toContain("card-gated")
  })

  it("widens the route diagram so a long alternate-route name is not clipped", () => {
    const short = renderTripOverviewHtml(mustParse(SAMPLE_BRANCH_MAP), new Map())
    const raw = structuredClone(SAMPLE_BRANCH_MAP)
    raw.routes![0]!.name = "Señor Prawns Shortcut"
    const long = renderTripOverviewHtml(mustParse(raw), new Map())
    const widthOf = (html: string) => Number(html.match(/<svg[^>]*\swidth="(\d+)"/)?.[1])
    expect(widthOf(long)).toBeGreaterThan(widthOf(short))
    expect(long).toContain("Señor Prawns Shortcut")
  })

  it("renders physicalMedia give-item outcomes (pick and distinct library)", () => {
    const raw = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(raw)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            kind: "give-item",
            to: "everyone",
            physicalMedia: {
              mode: "pick",
              pick: { source: "spotify", id: "sp-1", title: "Harvest", artist: "Neil Young", trackCount: 10 },
              condition: "good",
            },
          },
          {
            kind: "give-item",
            to: "everyone",
            physicalMedia: {
              mode: "library",
              library: { formats: ["LP"] },
              distinct: true,
            },
          },
        ],
      },
    ]
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    expect(html).toContain("Harvest — Neil Young (good)")
    expect(html).toContain("random library record [LP]")
    expect(html).toContain("(distinct per person)")
  })

  it("renders apply-effect outcomes (ADR 0247)", () => {
    const raw = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(raw)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "apply-effect", effect: "interface-blur", minutes: 3, stacks: 4, to: "everyone" },
        ],
      },
    ]
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    expect(html).toContain("Interface blur ×4 (3 min)")
    expect(html).toContain("to everyone online")
  })

  it("renders give-coin outcomes (ADR 0255)", () => {
    const raw = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(raw)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ kind: "give-coin", amount: 50, to: "everyone" }],
      },
    ]
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    expect(html).toContain("Give 50 coins to everyone online")
  })

  it("renders reveal outcomes (ADR 0259)", () => {
    const raw = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(raw)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ kind: "reveal", site: "gas-stop" }],
      },
    ]
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    expect(html).toContain("Reveal stop ⛽ Gas Stop")
  })

  it("renders install-part and remove-part outcomes (ADR 0260)", () => {
    const raw = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(raw)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "install-part", part: "road-trip:road-grip-tires", by: "Mike" },
          { kind: "remove-part", part: "road-trip:road-grip-tires" },
        ],
      },
    ]
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    expect(html).toContain("Install")
    expect(html).toContain("(Mike)")
    expect(html).toContain("Remove")
    expect(html).toContain('data-item-id="road-trip:road-grip-tires"')
  })

  it("renders story beats as a chronological timeline with conditions and variants (ADR 0245)", () => {
    const raw = structuredClone(SAMPLE_TRIP_MAP)
    raw.keyItems = [{ id: "pass", name: "Backstage Pass" }]
    mapSites(raw)[0]!.beats = [
      { at: "departure", narrative: "Waving goodbye." },
      { at: 3, narrative: "Three minutes in.", narrativeVariant: "warning" },
      { at: "arrival", narrative: "Pulling in." },
      { at: 1, when: { not: { has: "pass" } }, narrative: "One minute in." },
      {
        at: 2,
        when: { has: "pass" },
        whenAt: "now",
        narrative: "Still holding the pass.",
      },
    ]
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    const order = [
      "Pulling in.",
      "One minute in.",
      "Still holding the pass.",
      "Three minutes in.",
      "Waving goodbye.",
    ].map((t) => html.indexOf(t))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).toContain('class="beat-at beat-at-timed">+3 min')
    expect(html).toContain('<span class="beat-variant">warning</span>')
    expect(html).toContain("🔑 only if van lacks Backstage Pass")
    expect(html).toContain('title="Checked when this minute arrives">now</span>')
    expect(html).toContain("Timed beats fire only while the van is parked here")
  })

  it("renders a resolved speaker as a portrait bubble and keeps an unknown speaker as prose (ADR 0254)", () => {
    const raw = structuredClone(SAMPLE_TRIP_MAP)
    raw.characters = [
      {
        id: "clerk",
        name: "Bo <clerk>",
        icon: "🎧",
        imageUrl: "https://cdn.listeningroom.club/assets/maps/sites/bo.png",
      },
      { id: "bard", name: "Ada", icon: "🪕" },
    ]
    mapSites(raw)[0]!.beats = [
      {
        at: "arrival",
        speaker: "clerk",
        narrative: "Welcome <b>in</b>.",
        narrativeVariant: "warning",
      },
      { at: 1, speaker: "bard", narrative: "Have a song." },
      { at: "departure", speaker: "ghost", narrative: "Still prose.", narrativeVariant: "warning" },
    ]
    // An unknown speaker is a lint error, and the export still renders that map.
    const html = renderTripOverviewHtml(tripMapSchema.parse(raw), new Map())

    const portrait = html.slice(html.indexOf('<div class="speech">'), html.indexOf("</p></div></div>") + "</p></div></div>".length)
    expect(portrait).toContain('class="speech-portrait"')
    expect(portrait).toContain('src="https://cdn.listeningroom.club/assets/maps/sites/bo.png"')
    expect(portrait).toContain("Bo &lt;clerk&gt;")
    expect(portrait).toContain("Welcome &lt;b&gt;in&lt;/b&gt;.")
    expect(portrait).not.toContain("beat-variant")
    expect(portrait).not.toContain("<b>in</b>")

    expect(html).toContain('<div class="speech-portrait" aria-hidden="true">🪕</div>')
    expect(html).toContain("Ada")
    expect(html).toContain("Have a song.")
    expect(html).toContain('<p class="prose beat-line">Still prose.</p>')
    expect(html).toContain('<span class="beat-variant">warning</span>')
    expect(html.match(/class="speech"/g)).toHaveLength(2)
  })

  it("shows each event's trigger, layer, and key-item gate (ADR 0248)", () => {
    const raw = structuredClone(SAMPLE_TRIP_MAP)
    raw.keyItems = [{ id: "ticket", name: "Ticket Stub" }]
    raw.stops.push({
      kind: "event",
      id: "usher",
      name: "Usher",
      icon: "🎟️",
      mile: 3,
      when: { has: "ticket" },
    })
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    const card = html.slice(html.indexOf('id="event-usher"'))
    expect(card).toContain('class="trigger trigger-gated"')
    expect(card).toContain("📍 At mile 3")
    expect(card).toContain("🔑 only if van has Ticket Stub")
    expect(card).toContain("Otherwise it is skipped entirely")
    expect(html).toContain("Usher (mi 3")
    expect(html).toContain("· only if van has Ticket Stub")
    expect(html).toContain('class="trigger"><h5>Trigger</h5><div><strong>📍 At mile 9')
  })

  it("draws every key-item condition as an amber pill, never as plain text", () => {
    const raw = structuredClone(SAMPLE_BRANCH_MAP)
    raw.keyItems = [...(raw.keyItems ?? []), { id: "ticket", name: "Ticket Stub" }]
    mapSites(raw)[0]!.beats = [
      ...(mapSites(raw)[0]!.beats ?? []),
      { at: "departure", outcomes: [{ kind: "give-key", key: "ticket" }] },
      { at: "departure", outcomes: [{ kind: "take-key", key: "ticket", when: { has: "ticket" } }] },
    ]
    mapSites(raw)[0]!.shop = {
      offers: [{ definitionId: "road-trip:trip-guide", when: { has: "ticket" } }],
    }
    raw.stops.push({
      kind: "event",
      id: "usher",
      name: "Usher",
      icon: "🎟️",
      mile: 3,
      when: { has: "ticket" },
    })
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    // Flow lists (unlocked by, given/taken by, diverted by) split "(if …)" into a pill.
    expect(html).not.toContain("(if van has")
    expect(html).toMatch(/taken by [^<]+ <span class="cond-chip"[^>]*>🔑 if van has Ticket Stub<\/span>/)
    // Shop offer conditions.
    expect(html).toMatch(/\(catalog price\) <span class="cond-chip"[^>]*>🔑 if van has Ticket Stub/)
    // The event's key-gated badge and its "otherwise" message.
    expect(html).toContain('<span class="badge badge-key">🔑 Key-gated</span>')
    expect(html).toContain('<span class="cond-note">Otherwise it is skipped entirely')
  })

  it("spells out an event's challenge, its gear, and what each result does (ADR 0295)", () => {
    const raw = structuredClone(SAMPLE_TRIP_MAP)
    raw.stops.push({
      kind: "event",
      id: "cop",
      name: "Pulled over",
      icon: "🚓",
      mile: 3,
      parkMinutes: 2,
      parkedStatus: "Sweating",
      beats: [
        {
          at: "arrival",
          outcomes: [
            {
              kind: "challenge",
              id: "papers",
              prompt: "License and registration?",
              gear: ["cb-radio"],
              resolutions: [{ kind: "answer", acceptedAnswers: ["glovebox"] }],
              holdUntilMinutes: 5,
              onSolve: { narrative: "Drive safe, folks." },
              onExpire: { outcomes: [{ kind: "charge", purpose: "roadside", baseCost: 80 }] },
            },
          ],
        },
      ],
    })
    const html = renderTripOverviewHtml(mustParse(raw), new Map())
    const card = html.slice(html.indexOf('id="event-cop"'))
    expect(card).toContain("Stops 2 min: Sweating")
    expect(card).toContain("License and registration?")
    expect(card).toContain("Answers: glovebox")
    expect(card).toContain('data-item-id="road-trip:cb-radio"')
    expect(card).toContain("Time limit: 5 min")
    expect(card).toContain("Drive safe, folks.")
    expect(card).toContain("If time runs out")
    expect(card).toContain("Room pays (Roadside service): 80 coins")
  })
})
