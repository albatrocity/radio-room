/**
 * Browser-safe entry for the Game Studio trip simulator (ADR 0221). Must not
 * import `./index` (the plugin), only the pure trip runtime and presenters.
 */
export {
  TripSimRoom,
  effectToChat,
  giveItemsToChat,
  freezeStoreForRoom,
  type SimIncidentItem,
  type SimShops,
  type SimTraveler,
  type TripSimRoomCheckpoint,
  type TripSimSnapshot,
} from "./trip/simRoom"
export {
  TripSim,
  type OpenPoll,
  type SimEvent,
  type SimStep,
  type TripSimCheckpoint,
} from "./trip/testSim"
export { buildStatusLines, buildTripStore } from "./trip/projection"
export { poolCardView, skipPollPresentation } from "./presenters"
export { PLUGIN_NAME as ROAD_TRIP_PLUGIN_NAME } from "./types"
export { conditionFacts, type TripLogEntry, type TripState, type SkipVotes } from "./trip/state"
export { siteShopScopeId } from "./trip/helpers"
export type { TripEffect } from "./trip/transitions"
export type { VoteTarget } from "./trip/flow"
