import { isNil } from "lodash/fp"
import {
  useCanAddToQueue,
  useCurrentRoom,
  useIsAdmin,
  useIsAuthenticated,
  useStationMeta,
} from "../hooks/useActors"
import { canOfferAddToQueue } from "../lib/canDj"

export default function useCanDj() {
  const meta = useStationMeta()
  const room = useCurrentRoom()
  const isDj = useCanAddToQueue()
  const isAdmin = useIsAdmin()
  const isAuthenticated = useIsAuthenticated()

  return canOfferAddToQueue({
    playbackMode: room?.playbackMode,
    hasNowPlaying: !isNil(meta?.title ?? meta?.track),
    isAuthenticated,
    isDj,
    isAdmin,
  })
}
