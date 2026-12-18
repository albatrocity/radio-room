import {
  MIN_SITE_SPACING_MILES,
  ROUTE_END_TOLERANCE_MILES,
  fuelPlan,
  isDestination,
  parkPlan,
  resolveSiteSettings,
  resolveTripTuning,
  routeMiles,
  siteShopRequest,
  sortedSites,
  type SiteShopRequest,
} from "./derive"
import {
  PHYSICAL_MEDIA_FORMATS,
  formatPhysicalMediaList,
  type PhysicalMediaFormat,
  type PhysicalMediaStock,
} from "@repo/types"
import {
  conditionChoses,
  conditionKeys,
  conditionReadsChose,
  conditionReadsSolved,
  conditionSolved,
} from "./conditions"
import { conditionSources, outcomeSources } from "./flowOutline"
import { eventTrigger, nearestMechanicAhead } from "./incidents"
import {
  altRoute,
  enumeratePaths,
  forkParent,
  pathLabel,
  rejoinRoute,
  routeLength,
  siteRoute,
} from "./paths"
import {
  MAIN_ROUTE_ID,
  beatIsStrictlyAfter,
  resolutionVia,
  storyChallengesOnBeats,
  storyPollsOnBeats,
  type ChallengeResolution,
  type StoryBeat,
  type TripMap,
} from "./schema"
import { tripKeyIdForDefinition, tripKeyItemDefinitionId } from "./tripKeyItems"
import { isVanPartDefinitionId, vanConsumable } from "./van"

export type TripMapIssueSeverity = "error" | "warning"

export type TripMapIssue = {
  severity: TripMapIssueSeverity
  code: string
  message: string
  /** JSON-ish path for editor highlighting, e.g. `sites.2.mile`. */
  path?: string
  siteId?: string
}

export type ShopValidationResult =
  | { ok: true; warnings?: string[] }
  | { ok: false; errors: string[] }

export type LintTripMapDeps = {
  /** Validate one site's offers and record bin (Item Shops `shopAccess.validateShop`). */
  validateShop?: (req: SiteShopRequest) => ShopValidationResult
  /** Planned departure time (ms) for the deadline check. */
  departAt?: number
  /** Asset CDN origin that published site art should live under. */
  assetBaseUrl?: string
}

export const DEFAULT_ASSET_CDN_BASE_URL = "https://cdn.listeningroom.club"

/** Key prefix Game Studio publishes site images and GLBs under (content-addressed). */
export const SITE_ASSET_KEY_PREFIX = "assets/maps/sites/"

/**
 * Trip map lint (M5). Errors block loading and departure; warnings are shown to the host and
 * designer only.
 */
export function lintTripMap(map: TripMap, deps: LintTripMapDeps = {}): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const miles = routeMiles(map.route)
  const routeIds = new Set([MAIN_ROUTE_ID, ...(map.routes ?? []).map((route) => route.id)])
  const lengthOf = (route: string) => (routeIds.has(route) ? routeLength(map, route) : miles)

  const destinations = map.sites.filter(
    (site) => isDestination(site) && siteRoute(site) === MAIN_ROUTE_ID,
  )
  if (destinations.length === 0) {
    issues.push({
      severity: "error",
      code: "no-destination",
      message: 'The map needs one site with role "destination" at the end of the route.',
      path: "sites",
    })
  } else if (destinations.length > 1) {
    issues.push({
      severity: "error",
      code: "multiple-destinations",
      message: "Only one site can be the destination.",
      path: "sites",
    })
  }
  for (const destination of destinations) {
    if (Math.abs(destination.mile - miles) > ROUTE_END_TOLERANCE_MILES) {
      issues.push({
        severity: "error",
        code: "destination-not-at-end",
        message: `The destination is at mile ${fmt(destination.mile)} but the route is ${fmt(miles)} miles (drive minutes × base mph).`,
        path: `sites.${map.sites.indexOf(destination)}.mile`,
        siteId: destination.id,
      })
    }
  }

  const assetOrigin = `${(deps.assetBaseUrl ?? DEFAULT_ASSET_CDN_BASE_URL).replace(/\/+$/, "")}/`
  const seen = new Set<string>()
  const vanFormats = resolveTripTuning(map).vanPlayback.formats
  map.narrativeSounds?.forEach((sound, soundIndex) => {
    if (sound.url && !sound.url.startsWith(assetOrigin)) {
      issues.push({
        severity: "warning",
        code: "non-cdn-asset",
        message: `Trip departure sound ${soundIndex + 1} isn't on the asset CDN; publish it from Game Studio so it can't move or vanish.`,
        path: `narrativeSounds.${soundIndex}.url`,
      })
    }
  })
  map.characters?.forEach((character, index) => {
    if (character.imageUrl && !character.imageUrl.startsWith(assetOrigin)) {
      issues.push({
        severity: "warning",
        code: "non-cdn-asset",
        message: `${character.name}'s portrait isn't on the asset CDN; publish it from Game Studio so it can't move or vanish.`,
        path: `characters.${index}.imageUrl`,
      })
    }
  })
  map.sites.forEach((site, index) => {
    const assets = [
      { label: "image", url: site.imageUrl, path: `sites.${index}.imageUrl` },
      { label: "3D model", url: site.model?.url, path: `sites.${index}.model.url` },
      ...(site.narrativeSounds ?? []).map((sound, soundIndex) => ({
        label: `${sound.trigger} sound`,
        url: sound.url,
        path: `sites.${index}.narrativeSounds.${soundIndex}.url`,
      })),
    ]
    for (const asset of assets) {
      if (asset.url && !asset.url.startsWith(assetOrigin)) {
        issues.push({
          severity: "warning",
          code: "non-cdn-asset",
          message: `${site.name}'s ${asset.label} isn't on the asset CDN; publish it from Game Studio so it can't move or vanish.`,
          path: asset.path,
          siteId: site.id,
        })
      }
    }

    if (seen.has(site.id)) {
      issues.push({
        severity: "error",
        code: "duplicate-site-id",
        message: `Site id "${site.id}" is used more than once.`,
        path: `sites.${index}.id`,
        siteId: site.id,
      })
    }
    seen.add(site.id)

    const siteMiles = lengthOf(siteRoute(site))
    if (site.mile > siteMiles + ROUTE_END_TOLERANCE_MILES) {
      issues.push({
        severity: "error",
        code: "site-beyond-route",
        message: `${site.name} is at mile ${fmt(site.mile)}, past the end of its route (${fmt(siteMiles)}).`,
        path: `sites.${index}.mile`,
        siteId: site.id,
      })
    }

    const settings = resolveSiteSettings(map, site)
    if (settings.optional) {
      const leadMiles = (map.route.baseMph * settings.pollLeadMs) / 3_600_000
      if (siteRoute(site) === MAIN_ROUTE_ID && site.mile < leadMiles) {
        issues.push({
          severity: "warning",
          code: "poll-before-departure",
          message: `${site.name}'s skip poll would open before departure; it will use its default (${settings.skipDefault}).`,
          path: `sites.${index}.mile`,
          siteId: site.id,
        })
      }
      if (settings.pollDurationMs > settings.pollLeadMs) {
        issues.push({
          severity: "warning",
          code: "poll-longer-than-lead",
          message: `${site.name}'s skip poll lasts longer than its lead; it will close early at the exit.`,
          path: `sites.${index}.skipPoll`,
          siteId: site.id,
        })
      }
      if (
        settings.mystery &&
        site.skipPoll?.question &&
        site.skipPoll.question.toLowerCase().includes(site.name.toLowerCase())
      ) {
        issues.push({
          severity: "warning",
          code: "mystery-names-site",
          message: `${site.name} is a mystery poll but its question names the site.`,
          path: `sites.${index}.skipPoll.question`,
          siteId: site.id,
        })
      }
    } else if (site.skipPoll && !isDestination(site)) {
      issues.push({
        severity: "warning",
        code: "skip-poll-on-mandatory",
        message: `${site.name} is mandatory, so its skip-poll settings are ignored.`,
        path: `sites.${index}.skipPoll`,
        siteId: site.id,
      })
    }

    const offers = site.shop?.offers ?? []
    const shopRequest = siteShopRequest(site)
    if (shopRequest && deps.validateShop) {
      const result = deps.validateShop(shopRequest)
      if (!result.ok) {
        for (const error of result.errors) {
          issues.push({
            severity: "error",
            code: "unknown-item",
            message: `${site.name}: ${error}`,
            path: `sites.${index}.shop.offers`,
            siteId: site.id,
          })
        }
      } else {
        for (const warning of result.warnings ?? []) {
          issues.push({
            severity: "warning",
            code: "shop-availability",
            message: `${site.name}: ${warning}`,
            path: `sites.${index}.shop`,
            siteId: site.id,
          })
        }
      }
    }
    if (isDestination(site) && site.services?.gas) {
      issues.push({
        severity: "warning",
        code: "gas-at-destination",
        message: `${site.name} is the destination, so its gas service is ignored.`,
        path: `sites.${index}.services.gas`,
        siteId: site.id,
      })
    }
    if ((site.shop || site.services?.physicalMedia) && !shopRequest) {
      issues.push({
        severity: "warning",
        code: "empty-shop",
        message: `${site.name} has a shop with no offers and sells no records; no shop will open there.`,
        path: `sites.${index}.shop`,
        siteId: site.id,
      })
    }
    const sold = soldFormats(site.services?.physicalMedia)
    if (sold.length > 0) {
      const unplayable = sold.filter((format) => !vanFormats.includes(format))
      if (unplayable.length > 0) {
        issues.push({
          severity: "warning",
          code: "van-cannot-play",
          message: `${site.name} sells ${formatPhysicalMediaList(unplayable)} the van can't play; travelers need their own player.`,
          path: `sites.${index}.services.physicalMedia`,
          siteId: site.id,
        })
      }
    }
    if (unboundedAllRecordShelf(site.services?.physicalMedia)) {
      issues.push({
        severity: "warning",
        code: "all-records-unbounded",
        message: `${site.name} lists every record in the room's library for each traveler; narrow the library filter or use picks if that shelf should stay small.`,
        path: `sites.${index}.services.physicalMedia.count`,
        siteId: site.id,
      })
    }
    if (site.shop?.sample && offers.length === 0) {
      issues.push({
        severity: "error",
        code: "sample-without-offers",
        message: `${site.name} samples a shop with no offers.`,
        path: `sites.${index}.shop.sample`,
        siteId: site.id,
      })
    } else if (site.shop?.sample && site.shop.sample.count > offers.length) {
      issues.push({
        severity: "warning",
        code: "sample-larger-than-pool",
        message: `${site.name}: everyone sees the whole pool.`,
        path: `sites.${index}.shop.sample.count`,
        siteId: site.id,
      })
    }
    if (isDestination(site) && site.services?.mechanic) {
      issues.push({
        severity: "warning",
        code: "mechanic-at-destination",
        message: `${site.name} is the destination, so Engine Failure never tows there.`,
        path: `sites.${index}.services.mechanic`,
        siteId: site.id,
      })
    }
  })

  const destinationMile = destinations[0]?.mile ?? miles
  issues.push(
    ...lintEvents(map, (route) => (route === MAIN_ROUTE_ID ? destinationMile : lengthOf(route))),
  )

  const ordered = sortedSites(map)
  const byRoute = (sites: typeof ordered) =>
    Array.from(routeIds).map((route) => sites.filter((site) => siteRoute(site) === route))
  for (const onRoute of byRoute(ordered))
  for (let i = 1; i < onRoute.length; i++) {
    const prev = onRoute[i - 1]!
    const site = onRoute[i]!
    // Tolerance so authored miles like 4 and 4.1 aren't rejected by float error.
    if (site.mile - prev.mile < MIN_SITE_SPACING_MILES - 1e-9) {
      issues.push({
        severity: "error",
        code: "sites-overlap",
        message: `${prev.name} and ${site.name} are less than ${MIN_SITE_SPACING_MILES} mi apart. Space sites out so the van reaches them one at a time.`,
        path: `sites.${map.sites.indexOf(site)}.mile`,
        siteId: site.id,
      })
    }
  }

  const optional = sortedSites(map).filter((s) => resolveSiteSettings(map, s).optional)
  for (const optionalSites of byRoute(optional))
  for (let i = 1; i < optionalSites.length; i++) {
    const prev = optionalSites[i - 1]!
    const site = optionalSites[i]!
    const leadMiles = (map.route.baseMph * resolveSiteSettings(map, site).pollLeadMs) / 3_600_000
    if (site.mile - prev.mile < leadMiles) {
      issues.push({
        severity: "warning",
        code: "exits-too-close",
        message: `${prev.name} and ${site.name} are closer than the skip-poll lead; their polls may overlap and one may fall back to its default.`,
        path: `sites.${map.sites.indexOf(site)}.mile`,
        siteId: site.id,
      })
    }
  }

  // Fuel and deadline run over every path through the forks (ADR 0222).
  const { paths, capped } = enumeratePaths(map)
  if (capped) {
    issues.push({
      severity: "warning",
      code: "too-many-paths",
      message: "Too many fork combinations to check every path; fuel and deadline checks cover the main road only.",
      path: "routes",
    })
  }
  const branching = paths.length > 1 || (map.routes?.length ?? 0) > 0
  for (const { path } of paths) {
    const label = branching ? ` (${pathLabel(map, path)})` : ""
    const fuel = fuelPlan(path.map)
    if (fuel.emptyAtMile !== null) {
      issues.push({
        severity: "warning",
        code: "gas-desert",
        message: `The tank runs dry around mile ${fmt(fuel.emptyAtMile)}${label} with no gas stop the van takes if nobody votes. Add a gas site before then, or lower tanks per trip.`,
        path: "route.tanksPerTrip",
      })
    }
    if (map.route.deadlineAt && deps.departAt !== undefined) {
      const deadline = Date.parse(map.route.deadlineAt)
      const earliest =
        deps.departAt + path.map.route.driveMinutes * 60_000 + parkPlan(path.map).mandatoryMs
      if (earliest > deadline) {
        issues.push({
          severity: "warning",
          code: "deadline-unreachable",
          message: `The destination can't be reached before the deadline${label} even without optional stops.`,
          path: "route.deadlineAt",
        })
      }
    }
  }

  issues.push(...lintBranches(map, paths.map((p) => p.path), capped))
  issues.push(...lintKeyItems(map))
  issues.push(...lintCharacters(map))
  issues.push(...lintStoryPolls(map))
  issues.push(...lintDepart(map))
  issues.push(...lintAdjustPrice(map))
  issues.push(...lintWhenAt(map))
  issues.push(...lintChallenges(map))
  issues.push(...lintEnqueue(map))
  return issues
}

/**
 * `whenAt` only affects elapsed key-style beats (ADR 0261). Arrival, departure,
 * and poll-gated beats already have a fixed moment.
 */
function lintWhenAt(map: TripMap): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const warn = (code: string, message: string, path: string) =>
    issues.push({ severity: "warning", code, message, path })

  const checkBeats = (
    beats: readonly StoryBeat[] | undefined,
    pathPrefix: string,
    name: string,
  ) => {
    ;(beats ?? []).forEach((beat, beatIndex) => {
      if (!beat.whenAt) return
      const path = `${pathPrefix}.beats.${beatIndex}.whenAt`
      if (beat.at === "arrival" || beat.at === "departure") {
        warn(
          "when-at-ignored",
          `${name}: whenAt only applies to timed beats. ${beat.at === "arrival" ? "Arrival" : "Departure"} already has a fixed moment.`,
          path,
        )
        return
      }
      if (conditionReadsChose(beat.when)) {
        warn(
          "when-at-ignored",
          `${name}: whenAt is ignored on a poll condition. The beat waits for the vote, then checks.`,
          path,
        )
      }
    })
  }

  map.sites.forEach((site, index) => checkBeats(site.beats, `sites.${index}`, site.name))
  ;(map.events ?? []).forEach((event, index) =>
    checkBeats(event.beats, `events.${index}`, event.name),
  )
  return issues
}

/**
 * `depart` ends a site stay early (ADR 0253). It cannot sit on a departure
 * beat, because those beats already run as the van leaves. A stop that also
 * pumps gas may still leave; an open fuel payment holds the van at runtime.
 */
function lintDepart(map: TripMap): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const error = (code: string, message: string, path: string) =>
    issues.push({ severity: "error", code, message, path })

  map.sites.forEach((site, index) => {
    ;(site.beats ?? []).forEach((beat, beatIndex) => {
      const outcomes = beat.outcomes ?? []
      outcomes.forEach((outcome, i) => {
        if (outcome.kind !== "depart") return
        const path = `sites.${index}.beats.${beatIndex}.outcomes.${i}`
        if (beat.at === "departure") {
          error(
            "depart-on-departure",
            `${site.name} leaves from a departure beat. Leave now belongs on an arrival or elapsed beat; departure beats already run as the van leaves.`,
            path,
          )
        }
      })
    })
  })

  for (const { outcome, path, name } of outcomeSources(map)) {
    if (outcome.kind !== "depart") continue
    if (path.startsWith("sites.")) continue
    error(
      "depart-outside-site",
      `${name} tries to leave a site, but Leave now only belongs on a site story beat.`,
      path,
    )
  }
  return issues
}

/**
 * `adjust-price` scales the parked site's shop (ADR 0262). It cannot sit on a
 * site departure beat (the shop is already closed). A site beat on a stop with
 * no shop is an authoring error; events and choices may still carry it.
 */
function lintAdjustPrice(map: TripMap): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const error = (code: string, message: string, path: string) =>
    issues.push({ severity: "error", code, message, path })

  map.sites.forEach((site, index) => {
    const hasShop = siteShopRequest(site) !== null
    ;(site.beats ?? []).forEach((beat, beatIndex) => {
      const outcomes = beat.outcomes ?? []
      outcomes.forEach((outcome, i) => {
        if (outcome.kind !== "adjust-price") return
        const path = `sites.${index}.beats.${beatIndex}.outcomes.${i}`
        if (beat.at === "departure") {
          error(
            "adjust-price-on-departure",
            `${site.name} adjusts prices from a departure beat. Adjust prices belongs on an arrival or elapsed beat; the shop is already closed when departure beats run.`,
            path,
          )
        }
        if (!hasShop) {
          error(
            "adjust-price-without-shop",
            `${site.name} adjusts shop prices, but this stop has no shop.`,
            path,
          )
        }
      })
    })
  })

  return issues
}

/** Story-beat polls and the `chose` conditions that read them (ADR 0252). */
function lintStoryPolls(map: TripMap): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const error = (code: string, message: string, path: string) =>
    issues.push({ severity: "error", code, message, path })

  for (const { outcome, path, name } of outcomeSources(map)) {
    if (outcome.kind !== "poll") continue
    if (!path.includes(".beats.")) {
      error(
        "poll-outside-beat",
        `${name} opens a poll, but polls belong on a site or event story beat.`,
        path,
      )
    }
  }

  const checkBeats = (beats: readonly StoryBeat[] | undefined, pathPrefix: string, name: string) => {
    const polls = storyPollsOnBeats(beats)
    const seen = new Set<string>()
    for (const { index, poll } of polls) {
      if (seen.has(poll.id)) {
        error(
          "duplicate-poll-id",
          `${name} opens poll "${poll.id}" more than once.`,
          `${pathPrefix}.beats.${index}.outcomes`,
        )
      }
      seen.add(poll.id)
    }
    const byId = new Map(polls.map(({ index, poll }) => [poll.id, { index, poll }]))

    ;(beats ?? []).forEach((beat, beatIndex) => {
      const whens: { when: NonNullable<StoryBeat["when"]>; path: string }[] = []
      if (beat.when) whens.push({ when: beat.when, path: `${pathPrefix}.beats.${beatIndex}.when` })
      ;(beat.outcomes ?? []).forEach((outcome, i) => {
        if (outcome.when) {
          whens.push({
            when: outcome.when,
            path: `${pathPrefix}.beats.${beatIndex}.outcomes.${i}.when`,
          })
        }
      })
      for (const { when, path } of whens) {
        if (!conditionReadsChose(when)) continue
        for (const { chose, option } of conditionChoses(when)) {
          const authored = byId.get(chose)
          if (!authored) {
            error(
              "unknown-poll",
              `${name} checks poll "${chose}", which no earlier beat on this stop opens.`,
              path,
            )
            continue
          }
          if (!authored.poll.options.some((o) => o.id === option)) {
            error(
              "unknown-poll-option",
              `${name} checks option "${option}" on poll "${chose}", which that poll doesn't offer.`,
              path,
            )
          }
          if (!beatIsStrictlyAfter(beat.at, beats![authored.index]!.at)) {
            error(
              "poll-not-earlier",
              `${name} checks poll "${chose}" before that poll can close. Put the check on a later beat.`,
              path,
            )
          }
        }
      }
    })
  }

  map.sites.forEach((site, index) => checkBeats(site.beats, `sites.${index}`, site.name))
  ;(map.events ?? []).forEach((event, index) =>
    checkBeats(event.beats, `events.${index}`, event.name),
  )
  return issues
}

/** Characters and beat speakers (ADR 0254). */
function lintCharacters(map: TripMap): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const error = (code: string, message: string, path: string) =>
    issues.push({ severity: "error", code, message, path })
  const characters = map.characters ?? []
  const characterIds = new Set<string>()
  const siteIds = new Set(map.sites.map((site) => site.id))

  characters.forEach((character, index) => {
    if (characterIds.has(character.id)) {
      error(
        "duplicate-character-id",
        `Character id "${character.id}" is used more than once.`,
        `characters.${index}.id`,
      )
    }
    characterIds.add(character.id)
    if (character.homeSiteId && !siteIds.has(character.homeSiteId)) {
      error(
        "unknown-character-home",
        `${character.name} lists home site "${character.homeSiteId}", which this trip doesn't define.`,
        `characters.${index}.homeSiteId`,
      )
    }
  })

  const checkBeats = (
    beats: readonly { speaker?: string }[] | undefined,
    pathPrefix: string,
    name: string,
  ) => {
    ;(beats ?? []).forEach((beat, beatIndex) => {
      if (!beat.speaker) return
      if (!characterIds.has(beat.speaker)) {
        error(
          "unknown-speaker",
          `${name} names speaker "${beat.speaker}", which this trip doesn't define.`,
          `${pathPrefix}.beats.${beatIndex}.speaker`,
        )
      }
    })
  }

  map.sites.forEach((site, index) => checkBeats(site.beats, `sites.${index}`, site.name))
  map.events?.forEach((event, index) => checkBeats(event.beats, `events.${index}`, event.name))

  return issues
}

/** Key items and the conditions that read them (ADR 0230). */
function lintKeyItems(map: TripMap): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const error = (code: string, message: string, path: string) =>
    issues.push({ severity: "error", code, message, path })
  const warn = (code: string, message: string, path: string) =>
    issues.push({ severity: "warning", code, message, path })
  const keys = map.keyItems ?? []
  const keyIds = new Set<string>()
  keys.forEach((key, index) => {
    if (keyIds.has(key.id)) error("duplicate-key-id", `Key item id "${key.id}" is used more than once.`, `keyItems.${index}.id`)
    keyIds.add(key.id)
  })
  const keyName = (id: string) => keys.find((k) => k.id === id)?.name ?? id

  const sources = outcomeSources(map)
  for (const { outcome, path, name } of sources) {
    if ((outcome.kind === "give-key" || outcome.kind === "take-key") && !keyIds.has(outcome.key)) {
      const verb = outcome.kind === "give-key" ? "gives" : "takes"
      error("unknown-key", `${name} ${verb} key item "${outcome.key}", which this trip doesn't define.`, `${path}.key`)
    }
    if (outcome.kind === "give-item" && outcome.item) {
      const key = tripKeyIdForDefinition(outcome.item)
      if (key !== undefined && !keyIds.has(key)) {
        error("unknown-key", `${name} gives key item "${key}", which this trip doesn't define.`, `${path}.item`)
      }
    }
  }
  for (const { condition, path, name } of conditionSources(map)) {
    for (const key of conditionKeys(condition)) {
      if (!keyIds.has(key)) {
        error("unknown-key", `${name} checks for key item "${key}", which this trip doesn't define.`, path)
      }
    }
  }
  map.sites.forEach((site, index) => {
    ;(site.shop?.offers ?? []).forEach((offer, i) => {
      const key = tripKeyIdForDefinition(offer.definitionId)
      if (key !== undefined && !keyIds.has(key)) {
        error("unknown-key", `${site.name} sells key item "${key}", which this trip doesn't define.`, `sites.${index}.shop.offers.${i}.definitionId`)
      }
    })
  })

  // A key nothing gives and no shop sells never reaches the van.
  keys.forEach((key, index) => {
    const given = sources.some((s) => s.outcome.kind === "give-key" && s.outcome.key === key.id)
    const definitionId = tripKeyItemDefinitionId(key.id)
    const sold = map.sites.some((site) => site.shop?.offers?.some((o) => o.definitionId === definitionId))
    if (!given && !sold) {
      warn("key-never-given", `Nothing gives ${key.name} and no shop sells it, so the van never holds it.`, `keyItems.${index}`)
    }
  })

  // Snapshot semantics: every `when` in a list reads the van as the list starts,
  // so an earlier give-key or take-key in the same list doesn't count.
  const lists = new Map<string, typeof sources>()
  for (const source of sources) {
    const list = source.path.slice(0, source.path.lastIndexOf("."))
    lists.set(list, [...(lists.get(list) ?? []), source])
  }
  for (const list of Array.from(lists.values())) {
    list.forEach((source, i) => {
      if (!source.outcome.when) return
      const read = conditionKeys(source.outcome.when)
      const changed = list
        .slice(0, i)
        .flatMap((s) => (s.outcome.kind === "give-key" || s.outcome.kind === "take-key" ? [s.outcome] : []))
        .find((o) => read.includes(o.key))
      if (changed) {
        const verb = changed.kind === "give-key" ? "given" : "taken"
        warn(
          "condition-reads-same-list-grant",
          `${source.name}: this outcome checks ${keyName(changed.key)}, which is ${verb} earlier in the same list. Conditions read the van as the list starts, so that change doesn't count yet.`,
          `${source.path}.when`,
        )
      }
    })
  }
  return issues
}

/** Layers, routes, outcomes, and choices (ADR 0222). */
function lintBranches(
  map: TripMap,
  paths: ReturnType<typeof enumeratePaths>["paths"][number]["path"][],
  capped: boolean,
): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const error = (code: string, message: string, path: string) =>
    issues.push({ severity: "error", code, message, path })
  const warn = (code: string, message: string, path: string) =>
    issues.push({ severity: "warning", code, message, path })
  const routes = map.routes ?? []
  const layers = map.layers ?? []
  const routeIds = new Set([MAIN_ROUTE_ID, ...routes.map((route) => route.id)])
  const layerIds = new Set(layers.map((layer) => layer.id))
  const siteIds = new Set(map.sites.map((site) => site.id))
  const seenRoutes = new Set<string>()
  const seenLayers = new Set<string>()

  const tripMaps = map.maps ?? []
  const mapIds = new Set<string>()
  tripMaps.forEach((tripMap, index) => {
    if (mapIds.has(tripMap.id)) error("duplicate-map-id", `Map id "${tripMap.id}" is used more than once.`, `maps.${index}.id`)
    mapIds.add(tripMap.id)
  })

  layers.forEach((layer, index) => {
    if (seenLayers.has(layer.id)) error("duplicate-layer-id", `Layer id "${layer.id}" is used more than once.`, `layers.${index}.id`)
    seenLayers.add(layer.id)
    for (const mapId of layer.maps ?? []) {
      if (!mapIds.has(mapId)) {
        error("unknown-map", `${layer.name} opts into map "${mapId}", which this trip doesn't define.`, `layers.${index}.maps`)
      }
    }
  })

  tripMaps.forEach((tripMap, index) => {
    if (!layers.some((layer) => layer.maps?.includes(tripMap.id))) {
      warn("map-reveals-nothing", `No layer opts into ${tripMap.name}, so using it does nothing.`, `maps.${index}`)
    }
  })

  routes.forEach((route, index) => {
    const path = `routes.${index}`
    if (seenRoutes.has(route.id)) error("duplicate-route-id", `Route id "${route.id}" is used more than once.`, `${path}.id`)
    seenRoutes.add(route.id)
    const parent = forkParent(route)
    if (!routeIds.has(parent)) {
      error("unknown-route", `${route.name} forks off "${parent}", which isn't a route.`, `${path}.from.route`)
    } else if (route.from.mile > routeLength(map, parent) + ROUTE_END_TOLERANCE_MILES) {
      error("fork-beyond-route", `${route.name} forks at mile ${fmt(route.from.mile)}, past the end of its parent.`, `${path}.from.mile`)
    }
    if (route.layer && !layerIds.has(route.layer)) {
      error("unknown-layer", `${route.name}'s fork names layer "${route.layer}", which doesn't exist.`, `${path}.layer`)
    }
    const destinations = map.sites.filter((s) => siteRoute(s) === route.id && isDestination(s))
    if (route.end.kind === "rejoin") {
      const target = rejoinRoute(route)!
      if (!routeIds.has(target)) {
        error("unknown-route", `${route.name} rejoins "${target}", which isn't a route.`, `${path}.end.route`)
      } else if (route.end.mile > routeLength(map, target) + ROUTE_END_TOLERANCE_MILES) {
        error("rejoin-beyond-route", `${route.name} rejoins at mile ${fmt(route.end.mile)}, past the end of its target.`, `${path}.end.mile`)
      }
      if (target === parent && route.end.mile < route.from.mile - 1e-9) {
        error("rejoin-before-fork", `${route.name} rejoins before its fork, which would loop the van.`, `${path}.end.mile`)
      }
      if (destinations.length > 0) {
        error("rejoin-with-destination", `${route.name} rejoins another road, so it can't hold a destination.`, `${path}.end`)
      }
    } else {
      if (destinations.length !== 1) {
        error(
          destinations.length === 0 ? "route-without-destination" : "multiple-destinations",
          `${route.name} ends at its own destination, so it needs exactly one destination site.`,
          `${path}.end`,
        )
      }
      for (const destination of destinations) {
        const length = routeLength(map, route.id)
        if (Math.abs(destination.mile - length) > ROUTE_END_TOLERANCE_MILES) {
          error("destination-not-at-end", `${destination.name} is at mile ${fmt(destination.mile)} but ${route.name} is ${fmt(length)} miles.`, `sites.${map.sites.indexOf(destination)}.mile`)
        }
      }
    }
    if (route.entry.kind === "outcome" && !outcomeSources(map).some((s) => s.outcome.kind === "divert" && s.outcome.route === route.id)) {
      warn("route-never-taken", `Nothing diverts to ${route.name}, so the van never takes it.`, `${path}.entry`)
    }
    if (route.end.kind === "rejoin" && rejoinRoute(route) === parent) {
      for (const site of map.sites) {
        if (siteRoute(site) !== parent || isDestination(site)) continue
        if (site.mile > route.from.mile && site.mile < route.end.mile && !resolveSiteSettings(map, site).optional) {
          warn("mandatory-bypassable", `${route.name} bypasses ${site.name}, which is mandatory.`, `sites.${map.sites.indexOf(site)}`)
        }
      }
    }
  })

  // Route and layer references on content.
  const content = [
    ...map.sites.map((item, index) => ({ item, path: `sites.${index}`, name: item.name })),
    ...(map.events ?? []).map((item, index) => ({ item, path: `events.${index}`, name: item.name })),
  ]
  for (const { item, path, name } of content) {
    if (item.route && !routeIds.has(item.route)) {
      error("unknown-route", `${name} is on route "${item.route}", which doesn't exist.`, `${path}.route`)
    }
    if (item.layer && !layerIds.has(item.layer)) {
      error("unknown-layer", `${name} is in layer "${item.layer}", which doesn't exist.`, `${path}.layer`)
    }
  }
  map.sites.forEach((site, index) => {
    ;(site.beats ?? []).forEach((beat, beatIndex) => {
      if (typeof beat.at === "number" && beat.at <= 0) {
        error(
          "beat-not-after-start",
          `${site.name}: timed beats must come after arrival. Use "arrival" for opening copy.`,
          `sites.${index}.beats.${beatIndex}.at`,
        )
      }
    })
  })

  // Outcomes: references, and diverts need a fork ahead of their source.
  for (const { outcome, path, name, route, mile } of outcomeSources(map)) {
    if ((outcome.kind === "unlock" || outcome.kind === "lock") && !layerIds.has(outcome.layer)) {
      error("unknown-layer", `${name} ${outcome.kind}s layer "${outcome.layer}", which doesn't exist.`, path)
    }
    if (outcome.kind === "reveal" && !siteIds.has(outcome.site)) {
      error("unknown-site", `${name} reveals "${outcome.site}", which isn't a stop on this trip.`, path)
    }
    if (
      (outcome.kind === "install-part" || outcome.kind === "remove-part") &&
      !isVanPartDefinitionId(outcome.part)
    ) {
      const verb = outcome.kind === "install-part" ? "installs" : "removes"
      error(
        "unknown-part",
        `${name} ${verb} "${outcome.part}", which isn't a lasting van part.`,
        `${path}.part`,
      )
    }
    if (outcome.kind === "divert") {
      const target = altRoute(map, outcome.route)
      if (!target) {
        error("unknown-route", `${name} diverts to "${outcome.route}", which isn't a route.`, path)
      } else if (route !== undefined && mile !== undefined && forkParent(target) === route && target.from.mile < mile) {
        error("divert-behind", `${name} diverts to ${target.name}, but its fork is behind it.`, path)
      }
    }
  }

  // Choices.
  ;(map.events ?? []).forEach((event, index) => {
    const choices = (event.resolution ?? []).flatMap((entry, i) => (entry.kind === "choice" ? [{ entry, i }] : []))
    for (const { entry, i } of choices) {
      if (!entry.options.some((option) => option.id === entry.default)) {
        error("choice-default", `${event.name}: the choice's default isn't one of its options.`, `events.${index}.resolution.${i}.default`)
      }
      const ids = new Set(entry.options.map((o) => o.id))
      if (ids.size !== entry.options.length) {
        error("choice-duplicate-option", `${event.name}: two choice options share an id.`, `events.${index}.resolution.${i}.options`)
      }
    }
    if (event.effect?.kind === "slow" && choices.length > 1) {
      error("slow-multiple-choices", `${event.name} slows the van, so it can host only one choice.`, `events.${index}.resolution`)
    }
  })

  // Layers nothing unlocks.
  const unlocked = new Set(
    outcomeSources(map).flatMap((s) => (s.outcome.kind === "unlock" ? [s.outcome.layer] : [])),
  )
  layers.forEach((layer, index) => {
    if (!unlocked.has(layer.id) && !layer.maps?.some((id) => mapIds.has(id))) {
      warn("layer-never-unlocked", `Nothing unlocks ${layer.name}, so its stops never appear.`, `layers.${index}`)
    }
  })

  // A path that revisits a stretch of road loops (only checkable under the cap).
  if (!capped) {
    for (const path of paths) {
      const seen: { route: string; from: number; to: number }[] = []
      const loops = path.segments.some((segment) => {
        const hit = seen.some(
          (s) => s.route === segment.route && segment.fromMile < s.to - 1e-9 && s.from < segment.toMile - 1e-9,
        )
        seen.push({ route: segment.route, from: segment.fromMile, to: segment.toMile })
        return hit
      })
      if (loops) {
        error("route-cycle", `The roads loop: ${pathLabel(map, path)} drives the same stretch twice.`, "routes")
        break
      }
    }
  }
  return issues
}

export function hasLintErrors(issues: TripMapIssue[]): boolean {
  return issues.some((issue) => issue.severity === "error")
}

/** Trip event rules (ADR 0220). `endOf`: where an event's route ends (main: the destination). */
function lintEvents(map: TripMap, endOf: (route: string) => number): TripMapIssue[] {
  // Mechanic lookups on main read main alone (sites on other routes sit at their own miles).
  const mainOnly: TripMap = { ...map, sites: map.sites.filter((s) => siteRoute(s) === MAIN_ROUTE_ID) }
  const issues: TripMapIssue[] = []
  const events = map.events ?? []
  const eventIds = new Set<string>()
  // Fuel events are tried in order; one without a `when` hides every one after it (ADR 0248).
  let unconditionalFuel: string | null = null
  events.forEach((event, index) => {
    const path = `events.${index}`
    const error = (code: string, message: string, at = path) =>
      issues.push({ severity: "error", code, message, path: at })
    const label = event.name
    if (eventIds.has(event.id)) {
      error("duplicate-event-id", `Event id "${event.id}" is used more than once.`, `${path}.id`)
    }
    eventIds.add(event.id)

    const chain = event.resolution ?? []
    if (event.effect?.kind === "slow" && event.durationMinutes === undefined) {
      error("slow-without-duration", `${label} slows the van but has no duration.`, `${path}.durationMinutes`)
    }
    if (event.effect?.kind === "stop" && chain.length === 0) {
      error("stop-without-resolution", `${label} stops the van but nothing resolves it.`, `${path}.resolution`)
    }
    chain.forEach((entry, entryIndex) => {
      if (entry.kind !== "item") return
      for (const item of entry.items ?? []) {
        if (!vanConsumable(item)) {
          error(
            "unknown-event-item",
            `${label}: "${item}" isn't a road-trip consumable, so it can't end the event.`,
            `${path}.resolution.${entryIndex}.items`,
          )
        }
      }
    })
    ;(event.beats ?? []).forEach((beat, beatIndex) => {
      if (typeof beat.at === "number" && beat.at <= 0) {
        error(
          "beat-not-after-start",
          `${label}: timed beats must come after the event starts. Use "arrival" for opening copy.`,
          `${path}.beats.${beatIndex}.at`,
        )
      }
    })

    if (eventTrigger(event) === "fuel") {
      if (unconditionalFuel !== null) {
        error(
          "multiple-fuel-events",
          `${label} follows an empty tank, but ${unconditionalFuel} always runs first. Give the earlier one a condition.`,
        )
      }
      if (!event.when) unconditionalFuel ??= label
      if (event.mile !== undefined) {
        error("fuel-event-with-mile", `${label} follows an empty tank, so it can't also have a mile.`, `${path}.mile`)
      }
      if (event.effect?.kind !== "stop" || !chain.some((entry) => entry.kind === "refuel")) {
        error(
          "fuel-event-without-refuel",
          `${label} follows an empty tank, so it must stop the van and refuel it.`,
          `${path}.resolution`,
        )
      }
      return
    }

    if (event.mile === undefined) {
      error("event-missing-mile", `${label} has no mile, so it never fires.`, `${path}.mile`)
      return
    }
    if (event.mile >= endOf(siteRoute(event))) {
      error(
        "event-beyond-route",
        `${label} at mile ${fmt(event.mile)} is at or past the end of its route, so it never fires.`,
        `${path}.mile`,
      )
      return
    }
    if (
      siteRoute(event) === MAIN_ROUTE_ID &&
      event.effect?.kind === "stop" &&
      chain.some((entry) => entry.kind === "tow") &&
      !nearestMechanicAhead(mainOnly, event.mile)
    ) {
      issues.push({
        severity: "warning",
        code: "no-mechanic",
        message: `${label} at mile ${fmt(event.mile)} has no Mechanic ahead; a mobile mechanic repairs it on the shoulder.`,
        path: `${path}.mile`,
      })
    }
  })
  return issues
}

function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/** Stop challenges and the `{ solved }` conditions that read them (ADR 0274). */
function lintChallenges(map: TripMap): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  const error = (code: string, message: string, path: string) =>
    issues.push({ severity: "error", code, message, path })
  const warn = (code: string, message: string, path: string) =>
    issues.push({ severity: "warning", code, message, path })

  for (const { outcome, path, name } of outcomeSources(map)) {
    if (outcome.kind !== "challenge") continue
    if (!path.startsWith("sites.") || path.includes(".onSolve.")) {
      error(
        path.includes(".onSolve.") ? "challenge-in-onsolve" : "challenge-outside-site",
        path.includes(".onSolve.")
          ? `${name} nests a challenge inside onSolve. A solve cannot open another challenge.`
          : `${name} opens a challenge, but challenges belong on a site story beat.`,
        path,
      )
    }
  }

  const checkResolutions = (
    resolutions: readonly ChallengeResolution[] | undefined,
    path: string,
    name: string,
  ) => {
    if (!resolutions || resolutions.length === 0) {
      error(
        "challenge-without-resolutions",
        `${name} opens a challenge with no way to solve it.`,
        path,
      )
      return
    }
    const vias = new Set<string>()
    resolutions.forEach((resolution, i) => {
      const via = resolutionVia(resolution)
      if (vias.has(via)) {
        error(
          "duplicate-resolution-via",
          `${name} has two resolutions that both record via "${via}".`,
          `${path}.resolutions.${i}`,
        )
      }
      vias.add(via)
      if (resolution.kind === "answer" && resolution.acceptedAnswers.length === 0) {
        error(
          "answer-without-accepted-answers",
          `${name} has an answer resolution with no accepted answers.`,
          `${path}.resolutions.${i}.acceptedAnswers`,
        )
      }
    })
  }

  const checkBeats = (
    beats: readonly StoryBeat[] | undefined,
    pathPrefix: string,
    name: string,
    site: boolean,
  ) => {
    const challenges = storyChallengesOnBeats(beats)
    const seenChallenges = new Set<string>()
    for (const { index, challenge } of challenges) {
      if (seenChallenges.has(challenge.id)) {
        error(
          "duplicate-challenge-id",
          `${name} opens challenge "${challenge.id}" more than once. Give each challenge its own id.`,
          `${pathPrefix}.beats.${index}.outcomes`,
        )
      }
      seenChallenges.add(challenge.id)
    }
    const byId = new Map(challenges.map(({ index, challenge }) => [challenge.id, { index, challenge }]))
    const readers = new Set<string>()

    ;(beats ?? []).forEach((beat, beatIndex) => {
      ;(beat.outcomes ?? []).forEach((outcome, i) => {
        if (outcome.kind !== "challenge") return
        const path = `${pathPrefix}.beats.${beatIndex}.outcomes.${i}`
        if (site && beat.at === "departure") {
          error(
            "challenge-on-departure",
            `${name} opens a challenge on a departure beat. Challenges belong on arrival or elapsed beats.`,
            path,
          )
        }
        checkResolutions(outcome.resolutions, path, name)
        const nested = outcome.onSolve?.outcomes ?? []
        nested.forEach((child, n) => {
          if (child.kind === "challenge") {
            error(
              "challenge-in-onsolve",
              `${name} nests a challenge inside onSolve. A solve cannot open another challenge.`,
              `${path}.onSolve.outcomes.${n}`,
            )
          }
        })
        const hasReader = (beats ?? []).some(
          (later) => later.when && conditionSolved(later.when).some((leaf) => leaf.solved === outcome.id),
        )
        const outcomeReads = (beats ?? []).some((later) =>
          (later.outcomes ?? []).some(
            (entry) => entry.when && conditionSolved(entry.when).some((leaf) => leaf.solved === outcome.id),
          ),
        )
        if (!outcome.onSolve && !hasReader && !outcomeReads) {
          warn(
            "challenge-unread",
            `${name} opens challenge "${outcome.id}" with no onSolve and no later beat that reads { solved }.`,
            path,
          )
        }
      })

      const whens: { when: NonNullable<StoryBeat["when"]>; path: string }[] = []
      if (beat.when) whens.push({ when: beat.when, path: `${pathPrefix}.beats.${beatIndex}.when` })
      ;(beat.outcomes ?? []).forEach((outcome, i) => {
        if (outcome.when) {
          whens.push({
            when: outcome.when,
            path: `${pathPrefix}.beats.${beatIndex}.outcomes.${i}.when`,
          })
        }
        if (outcome.kind === "challenge") {
          ;(outcome.onSolve?.outcomes ?? []).forEach((child, n) => {
            if (child.when) {
              whens.push({
                when: child.when,
                path: `${pathPrefix}.beats.${beatIndex}.outcomes.${i}.onSolve.outcomes.${n}.when`,
              })
            }
          })
        }
      })
      for (const { when, path } of whens) {
        if (!conditionReadsSolved(when)) continue
        for (const leaf of conditionSolved(when)) {
          readers.add(leaf.solved)
          const authored = byId.get(leaf.solved)
          if (!authored) {
            error(
              "unknown-challenge",
              `${name} checks challenge "${leaf.solved}", which no earlier beat on this stop opens.`,
              path,
            )
            continue
          }
          if (leaf.via !== undefined) {
            const vias = new Set(authored.challenge.resolutions.map(resolutionVia))
            vias.add("host")
            if (!vias.has(leaf.via)) {
              error(
                "condition-unknown-via",
                `${name} checks via "${leaf.via}" on challenge "${leaf.solved}", which that challenge doesn't record.`,
                path,
              )
            }
          }
          if (!beatIsStrictlyAfter(beat.at, beats![authored.index]!.at)) {
            error(
              "challenge-not-earlier",
              `${name} checks challenge "${leaf.solved}" before it can be solved. Put the check on a later beat.`,
              path,
            )
          }
        }
      }
    })
  }

  map.sites.forEach((site, index) => checkBeats(site.beats, `sites.${index}`, site.name, true))
  ;(map.events ?? []).forEach((event, index) =>
    checkBeats(event.beats, `events.${index}`, event.name, false),
  )
  return issues
}

/** `enqueue` needs a track pick; `"next"` warns because the room may not be app-controlled. */
function lintEnqueue(map: TripMap): TripMapIssue[] {
  const issues: TripMapIssue[] = []
  for (const { outcome, path, name } of outcomeSources(map)) {
    if (outcome.kind !== "enqueue") continue
    if (
      !outcome.track?.id ||
      outcome.track.id === "unpicked" ||
      !outcome.track.title ||
      !outcome.track.artist ||
      !outcome.track.source
    ) {
      issues.push({
        severity: "error",
        code: "enqueue-without-track",
        message: `${name} queues a track with no pick. Choose a track with a source, id, title, and artist.`,
        path,
      })
    }
    if (outcome.at === "next") {
      issues.push({
        severity: "warning",
        code: "enqueue-next",
        message: `${name} queues a track at next. That placement needs an app-controlled room; otherwise it falls back to last.`,
        path,
      })
    }
  }
  return issues
}

/**
 * Formats a bin can sell: the library filter's (every format when unset) plus
 * each pick's chosen format. A pick without one is inferred in the room, so
 * it could be any format.
 */
function soldFormats(stock: PhysicalMediaStock | undefined): PhysicalMediaFormat[] {
  if (!stock) return []
  const sold = new Set<PhysicalMediaFormat>()
  if (stock.library) {
    for (const format of stock.library.formats?.length ? stock.library.formats : PHYSICAL_MEDIA_FORMATS) {
      sold.add(format)
    }
  }
  for (const pick of stock.picks ?? []) {
    if (pick.format) sold.add(pick.format)
  }
  return PHYSICAL_MEDIA_FORMATS.filter((format) => sold.has(format))
}

/**
 * `count: "all"` with a library filter that matches every derived record
 * (no formats or genres). Authors can still ship it; warn about shelf size
 * (ADR 0267).
 */
function unboundedAllRecordShelf(stock: PhysicalMediaStock | undefined): boolean {
  if (!stock || stock.count !== "all" || !stock.library) return false
  return (stock.library.formats?.length ?? 0) === 0 && (stock.library.genres?.length ?? 0) === 0
}
