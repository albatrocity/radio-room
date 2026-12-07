import { useCallback, useEffect, useState } from "react"
import { HStack, Stack, Switch, Text, VStack } from "@chakra-ui/react"
import type { RoadTripHostBoardComponentProps } from "../../../../types/PluginComponent"
import { usePluginStore } from "../../../../hooks/usePluginStores"
import { usePluginComponentContext } from "../../context"
import { emitPluginAction } from "../../../../lib/emitPluginAction"
import { useSocketResultHandle } from "../../../../lib/subscribeForSocketResult"

/** Local default so Quick Access never imports `useTripStore` / plugin context. */
const DEFAULT_TRIP_KEY = "trip"

type HostBoardLayer = {
  id: string
  name: string
  icon: string
  unlocked: boolean
}

type HostBoardKeyItem = {
  id: string
  name: string
  icon: string
  held: boolean
}

type HostBoardData = {
  layers: HostBoardLayer[]
  keyItems: HostBoardKeyItem[]
  canEdit: boolean
}

type PluginActionAck = {
  success: boolean
  message?: string
  action?: string
  pluginName?: string
  data?: unknown
}

function isHostBoardData(value: unknown): value is HostBoardData {
  if (!value || typeof value !== "object") return false
  const v = value as Partial<HostBoardData>
  return Array.isArray(v.layers) && Array.isArray(v.keyItems) && typeof v.canEdit === "boolean"
}

/**
 * Admin switches for layers and key items (ADR 0257). Loads the roster over
 * `hostBoard` (socket-only); never reads locked names from the public trip store.
 */
export function RoadTripHostBoard({
  pluginName,
  group = "both",
  tripKey = DEFAULT_TRIP_KEY,
}: {
  pluginName: string
  group?: RoadTripHostBoardComponentProps["group"]
  tripKey?: string
}) {
  // Works in Quick Access (no PluginComponentContext) and on Trip / Van tabs.
  const pluginStore = usePluginStore(pluginName)
  const trip = pluginStore[tripKey]
  const { track } = useSocketResultHandle()
  const [board, setBoard] = useState<HostBoardData | null>(null)
  const [pending, setPending] = useState<string | null>(null)

  const fetchBoard = useCallback(() => {
    track(
      emitPluginAction(pluginName, "hostBoard", {
        toast: false,
        onSettled: (data: PluginActionAck) => {
          if (data.success && isHostBoardData(data.data)) setBoard(data.data)
        },
      }),
    )
  }, [pluginName, track])

  // Refetch whenever the public trip store is replaced (TRIP_UPDATED), so a
  // story outcome or another admin's flip moves the switches.
  useEffect(() => {
    fetchBoard()
  }, [fetchBoard, trip])

  const setLayer = (layerId: string, unlocked: boolean) => {
    setPending(`layer:${layerId}`)
    setBoard((prev) =>
      prev
        ? {
            ...prev,
            layers: prev.layers.map((layer) =>
              layer.id === layerId ? { ...layer, unlocked } : layer,
            ),
          }
        : prev,
    )
    track(
      emitPluginAction(pluginName, "setLayer", {
        params: { layerId, unlocked },
        onSettled: () => {
          setPending(null)
          fetchBoard()
        },
        onTimeout: () => {
          setPending(null)
          fetchBoard()
        },
      }),
    )
  }

  const setKeyItem = (keyId: string, held: boolean) => {
    setPending(`key:${keyId}`)
    setBoard((prev) =>
      prev
        ? {
            ...prev,
            keyItems: prev.keyItems.map((key) => (key.id === keyId ? { ...key, held } : key)),
          }
        : prev,
    )
    track(
      emitPluginAction(pluginName, "setKeyItem", {
        params: { keyId, held },
        onSettled: () => {
          setPending(null)
          fetchBoard()
        },
        onTimeout: () => {
          setPending(null)
          fetchBoard()
        },
      }),
    )
  }

  if (!board) return null

  const showLayers = group === "both" || group === "layers"
  const showKeys = group === "both" || group === "keys"
  const layers = showLayers ? board.layers : []
  const keys = showKeys ? board.keyItems : []
  if (layers.length === 0 && keys.length === 0) return null

  const canEdit = board.canEdit

  return (
    <VStack align="stretch" gap={3}>
      {layers.length > 0 ? (
        <Stack gap={2}>
          <Text fontSize="xs" fontWeight="semibold" textTransform="uppercase" color="fg.muted">
            Layers
          </Text>
          {layers.map((layer) => (
            <HStack key={layer.id} justify="space-between" gap={2}>
              <Text fontSize="sm" truncate>
                {layer.icon} {layer.name}
              </Text>
              <Switch.Root
                size="sm"
                checked={layer.unlocked}
                disabled={!canEdit || pending === `layer:${layer.id}`}
                onCheckedChange={(details) => setLayer(layer.id, details.checked)}
              >
                <Switch.HiddenInput />
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <Switch.Label fontSize="xs" color="fg.muted" minW="54px">
                  {layer.unlocked ? "Unlocked" : "Locked"}
                </Switch.Label>
              </Switch.Root>
            </HStack>
          ))}
          <Text fontSize="xs" color="fg.muted">
            Unlocking misses stops already behind the van.
          </Text>
        </Stack>
      ) : null}

      {keys.length > 0 ? (
        <Stack gap={2}>
          <Text fontSize="xs" fontWeight="semibold" textTransform="uppercase" color="fg.muted">
            Key items
          </Text>
          {keys.map((key) => (
            <HStack key={key.id} justify="space-between" gap={2}>
              <Text fontSize="sm" truncate>
                {key.icon} {key.name}
              </Text>
              <Switch.Root
                size="sm"
                checked={key.held}
                disabled={!canEdit || pending === `key:${key.id}`}
                onCheckedChange={(details) => setKeyItem(key.id, details.checked)}
              >
                <Switch.HiddenInput />
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <Switch.Label fontSize="xs" color="fg.muted" minW="54px">
                  {key.held ? "In the van" : "Not held"}
                </Switch.Label>
              </Switch.Root>
            </HStack>
          ))}
          <Text fontSize="xs" color="fg.muted">
            Giving a key the van already holds does nothing.
          </Text>
        </Stack>
      ) : null}
    </VStack>
  )
}

/** Schema-driven Trip / Van tab host board (`adminOnly`, ADR 0257). */
export function RoadTripHostBoardTemplateComponent({
  group = "both",
  tripKey = DEFAULT_TRIP_KEY,
}: RoadTripHostBoardComponentProps) {
  const { pluginName } = usePluginComponentContext()
  if (!pluginName) return null
  return <RoadTripHostBoard pluginName={pluginName} group={group} tripKey={tripKey} />
}
