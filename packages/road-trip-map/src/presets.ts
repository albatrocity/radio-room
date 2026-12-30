import { INCIDENT_PRESETS, INCIDENT_PRESET_IDS, type TripEventPresetBody } from "./incidents"
import type { TripEvent, TripSite } from "./schema"
import { VAN_ITEM_IDS, roadTripItemId } from "./van"

/** A site-library entry: everything but the id and mile, which the designer sets. */
export type SitePreset = {
  id: string
  label: string
  site: Omit<TripSite, "id" | "mile" | "presetId">
}

/** Generic site-library presets. */
export const GENERIC_SITE_PRESETS: SitePreset[] = [
  {
    id: "gas-station",
    label: "Gas station",
    site: {
      kind: "site",
      name: "Gas 'n' Go",
      description: "Two pumps, a humming ice machine, and a hand-lettered price sign.",
      icon: "⛽",
      parkMinutes: 2,
      services: { gas: { pricePerGallon: 8 } },
      shop: {
        title: "Gas 'n' Go counter",
        offers: [
          { definitionId: roadTripItemId(VAN_ITEM_IDS.fixAFlat) },
          { definitionId: roadTripItemId(VAN_ITEM_IDS.aaa) },
        ],
      },
    },
  },
  {
    id: "mechanic",
    label: "Mechanic",
    site: {
      kind: "site",
      name: "Hank's Garage",
      description: "Oil-stained bays, a radio tuned to the ballgame, and parts for days.",
      icon: "🔧",
      services: { mechanic: true },
      shop: {
        title: "Hank's parts counter",
        offers: [
          { definitionId: roadTripItemId(VAN_ITEM_IDS.spoiler) },
          { definitionId: roadTripItemId(VAN_ITEM_IDS.turbo) },
          { definitionId: roadTripItemId(VAN_ITEM_IDS.tires) },
          { definitionId: roadTripItemId(VAN_ITEM_IDS.horn) },
          { definitionId: roadTripItemId(VAN_ITEM_IDS.fixAFlat) },
          { definitionId: roadTripItemId(VAN_ITEM_IDS.cbRadio) },
        ],
      },
    },
  },
  {
    id: "record-shop",
    label: "Record shop",
    site: {
      kind: "site",
      name: "Record Shop",
      description: "Crates of used records and a hand-lettered genre map on the wall.",
      icon: "📀",
      services: { physicalMedia: { library: {} } },
      shop: { buybackRate: 0.1 },
    },
  },
  {
    id: "destination-venue",
    label: "Venue (destination)",
    site: {
      kind: "site",
      name: "The Venue",
      description: "Lights, sound check, and a crowd waiting. You made it.",
      icon: "🎸",
      role: "destination",
    },
  },
]

/** Instantiate a preset at a mile with a unique id. */
export function siteFromPreset(preset: SitePreset, id: string, mile: number): TripSite {
  return { ...structuredClone(preset.site), id, mile, presetId: preset.id }
}

/** A starting point for a new event: everything but the id and mile. */
export type EventStarter = {
  id: string
  label: string
  /** What it shows an author, for the menu. */
  help: string
  event: TripEventPresetBody
}

const INCIDENT_HELP: Record<string, string> = {
  "traffic-jam": "The van crawls until it clears.",
  "blown-tire": "Patch it in time, or pay for roadside service.",
  "engine-failure": "A tow to the next Mechanic, then repairs.",
  "out-of-gas": "Runs when the tank is empty.",
}

export const EVENT_STARTERS: readonly EventStarter[] = [
  ...INCIDENT_PRESET_IDS.map((id) => ({
    id,
    label: INCIDENT_PRESETS[id].name,
    help: INCIDENT_HELP[id]!,
    event: INCIDENT_PRESETS[id],
  })),
  {
    id: "pulled-over",
    label: "Pulled over",
    help: "The van stops until the room answers.",
    event: {
      kind: "event",
      name: "Pulled over",
      icon: "🚓",
      beats: [
        {
          at: "arrival",
          narrative: "Lights in the mirror. The van eases onto the shoulder.",
          outcomes: [
            {
              kind: "challenge",
              id: "papers",
              prompt: "License and registration?",
              resolutions: [{ kind: "answer", acceptedAnswers: ["license and registration"] }],
              onSolve: { narrative: "Drive safe, folks." },
            },
          ],
        },
        {
          at: 2,
          when: { not: { solved: "papers" } },
          narrative: "The officer taps the window. License. And registration.",
        },
      ],
    },
  },
  {
    id: "story",
    label: "Story only",
    help: "A line in chat as the van drives past.",
    event: {
      kind: "event",
      name: "Something on the road",
      icon: "🪧",
      beats: [{ at: "arrival", narrative: "Something goes by the window." }],
    },
  },
]

/** Instantiate a starter with a unique id; `mile` events also get a mile. */
export function eventFromStarter(starter: EventStarter, id: string, mile?: number): TripEvent {
  const event: TripEvent = { ...structuredClone(starter.event), id, presetId: starter.id }
  if (mile !== undefined && (event.trigger ?? "mile") === "mile") event.mile = mile
  return event
}
