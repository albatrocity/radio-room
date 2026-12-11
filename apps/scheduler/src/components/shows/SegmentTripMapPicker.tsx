import { useEffect, useMemo, useState } from "react"
import {
  Box,
  Button,
  CloseButton,
  Drawer,
  HStack,
  Spinner,
  Text,
  VStack,
  createListCollection,
  Select,
} from "@chakra-ui/react"
import {
  useClearShowSegmentTripMap,
  useSaveShowSegmentTripMap,
  useTripMaps,
} from "../../hooks/useTripMaps"

interface SegmentTripMapPickerProps {
  showId: string
  showSegmentId: string
  segmentTitle: string
  tripMapId: string | null
  open: boolean
  readOnly?: boolean
  onClose: () => void
}

export function SegmentTripMapPicker({
  showId,
  showSegmentId,
  segmentTitle,
  tripMapId,
  open,
  readOnly = false,
  onClose,
}: SegmentTripMapPickerProps) {
  const mapsQuery = useTripMaps()
  const saveMap = useSaveShowSegmentTripMap(showId)
  const clearMap = useClearShowSegmentTripMap(showId)
  const [draftId, setDraftId] = useState<string | null>(tripMapId)

  useEffect(() => {
    if (!open) return
    setDraftId(tripMapId)
  }, [open, showSegmentId, tripMapId])

  const maps = mapsQuery.data ?? []
  const collection = useMemo(
    () =>
      createListCollection({
        items: maps.map((m) => ({
          label: m.title ? `${m.title} (${m.id})` : m.id,
          value: m.id,
        })),
      }),
    [maps],
  )

  const dirty = draftId !== tripMapId
  const pending = saveMap.isPending || clearMap.isPending

  async function handleSave() {
    if (readOnly || !dirty) return
    if (draftId) {
      await saveMap.mutateAsync({ showSegmentId, tripMapId: draftId })
    } else {
      await clearMap.mutateAsync(showSegmentId)
    }
    onClose()
  }

  async function handleClear() {
    if (readOnly) return
    setDraftId(null)
    if (tripMapId) {
      await clearMap.mutateAsync(showSegmentId)
      onClose()
    }
  }

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(e) => {
        if (!e.open) onClose()
      }}
      placement="end"
      size="sm"
    >
      <Drawer.Backdrop />
      <Drawer.Positioner>
        <Drawer.Content>
          <Drawer.Header>
            <Drawer.Title>Road trip map</Drawer.Title>
            <Drawer.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Drawer.CloseTrigger>
          </Drawer.Header>
          <Drawer.Body>
            <VStack align="stretch" gap={4}>
              <Text fontSize="sm" color="fg.muted">
                {segmentTitle}
              </Text>
              <Text fontSize="sm">
                Choose a map saved in the Trip Map editor. Activating this segment loads the live
                document for that id.
              </Text>

              {mapsQuery.isLoading ? (
                <HStack>
                  <Spinner size="sm" />
                  <Text fontSize="sm">Loading maps…</Text>
                </HStack>
              ) : maps.length === 0 ? (
                <Text fontSize="sm" color="fg.muted">
                  No saved maps yet. Save one in the Trip Map editor first.
                </Text>
              ) : (
                <Select.Root
                  collection={collection}
                  value={draftId ? [draftId] : []}
                  onValueChange={(details) => {
                    if (readOnly) return
                    setDraftId(details.value[0] ?? null)
                  }}
                  disabled={readOnly || pending}
                  size="sm"
                >
                  <Select.HiddenSelect />
                  <Select.Label>Saved map</Select.Label>
                  <Select.Control>
                    <Select.Trigger>
                      <Select.ValueText placeholder="Select a map" />
                    </Select.Trigger>
                    <Select.IndicatorGroup>
                      <Select.Indicator />
                      <Select.ClearTrigger />
                    </Select.IndicatorGroup>
                  </Select.Control>
                  <Select.Positioner>
                    <Select.Content>
                      {collection.items.map((item) => (
                        <Select.Item key={item.value} item={item}>
                          {item.label}
                          <Select.ItemIndicator />
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Positioner>
                </Select.Root>
              )}

              {readOnly ? (
                <Text fontSize="xs" color="fg.muted">
                  This show is published. Clear or change the map on a draft or ready show.
                </Text>
              ) : null}
            </VStack>
          </Drawer.Body>
          <Drawer.Footer>
            <HStack w="full" justify="space-between">
              <Button
                variant="ghost"
                size="sm"
                colorPalette="red"
                disabled={readOnly || pending || (!draftId && !tripMapId)}
                onClick={() => void handleClear()}
                loading={clearMap.isPending}
              >
                Clear
              </Button>
              <Box>
                <Button variant="outline" size="sm" mr={2} onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={readOnly || !dirty || pending}
                  onClick={() => void handleSave()}
                  loading={saveMap.isPending}
                >
                  Save
                </Button>
              </Box>
            </HStack>
          </Drawer.Footer>
        </Drawer.Content>
      </Drawer.Positioner>
    </Drawer.Root>
  )
}
