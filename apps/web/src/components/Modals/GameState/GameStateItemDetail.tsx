import { useEffect, useMemo } from "react"
import { Box, HStack, Stack, Text, VStack } from "@chakra-ui/react"
import type {
  ItemDefinition,
  ItemShopsUserGameState,
  MediaCondition,
} from "@repo/types"
import {
  isPhysicalMediaDefinition,
  ITEM_SHOPS_PLUGIN_NAME,
  readItemCondition,
  resolveSlotPool,
} from "@repo/types"
import { resolveItemRarity, resolvePunchCountNoun } from "@repo/game-logic"
import AlbumTrackListView, { type AlbumViewHeader } from "../../AlbumTrackListView"
import ItemArtwork from "../../ItemArtwork"
import { ItemLoreMarkdown } from "../../ItemLoreMarkdown"
import { LinkifiedText } from "../../LinkifiedText"
import PathBreadcrumb from "../../PathBreadcrumb"
import { ItemRarityTag } from "../../PluginComponents/ItemRarityTag"
import { MediaConditionTag } from "../../PluginComponents/MediaConditionTag"
import { TourPunchList } from "../../PluginComponents/TourPunchList"
import { resolveDisplayArtworkFrame } from "../../../lib/resolveDisplayArtworkFrame"
import { resolveItemModelUrl } from "../../../lib/itemModelUrls"
import { stopTrackPreview, toggleTrackPreview } from "../../../actors/trackPreviewActor"
import { useCanAddToQueue, useIsAdmin } from "../../../hooks/useActors"
import { useSocketMachine } from "../../../hooks/useSocketMachine"
import { useTrackRoomPresence } from "../../../hooks/useTrackRoomPresence"
import { artistsLabel, releaseYear } from "../../../lib/albumHeaderFields"
import { mediaItemQueueTrack } from "../../../lib/mediaItemQueueTrack"
import {
  MEDIA_ITEM_TRACKS_EVENT_TYPES,
  mediaItemTracksMachine,
} from "../../../machines/mediaItemTracksMachine"
import useAddToQueue from "../../useAddToQueue"
import type { GameStateItemDetailFrame } from "../../../types/GameStateDetail"
import { LuChevronLeft } from "react-icons/lu"
import { useUserGameState } from "../UserGameStateContext"
import InventoryGiftSellControls from "./InventoryGiftSellControls"
import ShopDetailBuyControls from "./ShopDetailBuyControls"
import {
  brokenMediaOriginLabel,
  inventoryDisplayDescription,
} from "../../../lib/brokenMediaOriginLabel"

type Props = {
  frame: GameStateItemDetailFrame
  definition?: ItemDefinition
  /** Fill leftover panel height via the explicit flex chain (lg+ integrated panel). */
  fillHeight?: boolean
}

/**
 * Gift/sell for a held collection item. Shop detail never owns the item, and
 * bag items keep these actions on the inventory row.
 */
function CollectionGiftSell({
  frame,
  definition,
  padded = false,
}: {
  frame: GameStateItemDetailFrame
  definition?: ItemDefinition
  padded?: boolean
}) {
  const gameState = useUserGameState()
  if (frame.source !== "inventory") return null
  if (resolveSlotPool(definition) !== "collection") return null
  const item = gameState?.inventory?.items.find((entry) => entry.itemId === frame.inventoryItemId)
  if (!item) return null
  const controls = <InventoryGiftSellControls item={item} definition={definition} layout="split" />
  if (!padded) return controls
  return (
    <Box px={1} py={2}>
      {controls}
    </Box>
  )
}

/** Inventory Gift/Sell or shop Buy, in the same slot above the track list. */
function ItemDetailPrimaryActions({
  frame,
  definition,
  padded = false,
}: {
  frame: GameStateItemDetailFrame
  definition?: ItemDefinition
  padded?: boolean
}) {
  if (frame.source === "shop") {
    return <ShopDetailBuyControls frame={frame} padded={padded} />
  }
  return <CollectionGiftSell frame={frame} definition={definition} padded={padded} />
}

/**
 * Game State item detail body (ADR 0104): artwork or 3D model, description, lore
 * (ADR 0199), or the trackList album view.
 */
export default function GameStateItemDetail({ frame, definition, fillHeight = false }: Props) {
  const isAdmin = useIsAdmin()
  const canAddToQueue = useCanAddToQueue()
  const { addToQueue } = useAddToQueue()
  const gameState = useUserGameState()
  const layout = definition?.detailView?.layout ?? "default"
  const showTrackList = layout === "trackList"
  const showPunchCard = layout === "punchCard"
  const mediaKey = frame.mediaKey?.trim() || undefined
  const { getPresence: getTrackPresence } = useTrackRoomPresence(showTrackList)

  const inventoryItem =
    frame.source === "inventory" && frame.inventoryItemId
      ? gameState?.inventory?.items.find((entry) => entry.itemId === frame.inventoryItemId)
      : undefined
  const canAdd =
    frame.source === "inventory" &&
    Boolean(inventoryItem) &&
    (isAdmin || canAddToQueue) &&
    Boolean(mediaKey)
  const shopOffer =
    frame.source === "shop" && frame.shopOfferId != null
      ? gameState
          ?.getPluginState<ItemShopsUserGameState>(ITEM_SHOPS_PLUGIN_NAME)
          ?.currentShopInstance?.offers.find((row) => row.offerId === frame.shopOfferId)
      : undefined
  const condition: MediaCondition | undefined = inventoryItem
    ? isPhysicalMediaDefinition(definition)
      ? readItemCondition(inventoryItem)
      : undefined
    : shopOffer?.condition
  const artworkFrame = resolveDisplayArtworkFrame({
    mediaFormat: shopOffer?.mediaFormat ?? definition?.mediaFormat,
    condition,
    artworkFrame: shopOffer?.artworkFrame ?? definition?.artworkFrame,
  })

  const [tracksState, sendTracks] = useSocketMachine(
    mediaItemTracksMachine,
    undefined,
    MEDIA_ITEM_TRACKS_EVENT_TYPES,
  )
  const tracks = tracksState.context.tracks
  const loading = tracksState.matches("loading")
  const error = tracksState.context.error

  useEffect(() => {
    if (!showTrackList || !mediaKey) {
      sendTracks({ type: "RESET" })
      return
    }

    sendTracks({ type: "FETCH", mediaKey })

    // `gameStateNavMachine` stops preview audio on every nav transition; this
    // covers the rest — unmounting because the game session or payload went away.
    return () => {
      stopTrackPreview()
    }
  }, [showTrackList, mediaKey, sendTracks])

  const name = definition?.name ?? frame.title
  const originHint =
    inventoryItem != null
      ? brokenMediaOriginLabel(
          inventoryItem,
          definition,
          gameState?.definitionMap ?? new Map(),
        )
      : undefined
  const description = inventoryDisplayDescription(definition, originHint)
  const lore = definition?.lore?.trim() || undefined
  const firstTrack = tracks[0]

  const albumHeader = useMemo((): AlbumViewHeader => {
    return {
      title: name,
      artists: definition?.artist?.trim() || artistsLabel(firstTrack?.artists),
      year: releaseYear(firstTrack?.album?.releaseDate),
      sourceId: firstTrack?.source ?? "local",
      imageUrl: definition?.imageUrl,
      imageUrlLarge: definition?.imageUrlLarge,
      artworkFrame,
      icon: definition?.icon,
      rarity: definition != null ? resolveItemRarity(definition) : undefined,
      condition,
      description,
      lore,
    }
  }, [name, description, lore, definition, firstTrack, artworkFrame, condition])

  const primaryActions = <ItemDetailPrimaryActions frame={frame} definition={definition} />
  const itemDomId = frame.source === "inventory" ? frame.inventoryItemId : undefined

  if (showTrackList) {
    if (!mediaKey) {
      return (
        <Text fontSize="sm" color="fg.muted" pt={2}>
          No track list is available for this item.
        </Text>
      )
    }

    const list = (
      <AlbumTrackListView
        header={albumHeader}
        tracks={tracks}
        loading={loading}
        error={error}
        fillHeight={fillHeight}
        maxH={fillHeight ? undefined : "min(60vh, 28rem)"}
        defaultSourceId={firstTrack?.source ?? "local"}
        canPreviewTrack={(track) => (track.source ?? "local") === "local"}
        onPreview={(track, previewKey) =>
          toggleTrackPreview({
            trackKey: previewKey,
            trackId: track.id,
            mediaKey,
            source: track.source ?? "local",
          })
        }
        onAddToQueue={(track) => addToQueue(mediaItemQueueTrack(track))}
        showAddToQueue={canAdd}
        getTrackPresence={getTrackPresence}
        beforeTracks={<ItemDetailPrimaryActions frame={frame} definition={definition} padded />}
      />
    )
    if (!fillHeight) {
      return itemDomId ? <Box data-inventory-item-id={itemDomId}>{list}</Box> : list
    }
    return (
      <Box
        flex="1"
        minH={0}
        w="full"
        display="flex"
        flexDirection="column"
        overflow="hidden"
        data-inventory-item-id={itemDomId}
      >
        {list}
      </Box>
    )
  }

  // A cover image wins over the model, so only a model-only item gets the wide stage.
  const showModelStage =
    !definition?.imageUrl && resolveItemModelUrl(definition?.shortId, definition?.model) != null

  // `default` / `punchCard`: artwork or model stage, description, lore (ADR 0199).
  return (
    <Stack gap={4} pt={2} direction="column" align="center" data-inventory-item-id={itemDomId}>
      <Box w={showModelStage ? "full" : "28"} maxW={showModelStage ? "20rem" : undefined}>
        <ItemArtwork
          imageUrl={definition?.imageUrl}
          imageUrlLarge={definition?.imageUrlLarge}
          shortId={definition?.shortId}
          model={definition?.model}
          modelInteractive
          icon={definition?.icon}
          rarity={definition?.rarity}
          artworkFrame={artworkFrame}
          condition={condition}
          size="feature"
          alt={name}
        />
      </Box>
      <VStack gap={2} w="100%" maxW="sm" align="center">
        <Text fontWeight="semibold" fontSize="lg" textAlign="center">
          {name}
        </Text>
        <HStack gap={2} flexWrap="wrap" justify="center">
          {definition != null && <ItemRarityTag size="sm" rarity={resolveItemRarity(definition)} />}
          {condition != null && <MediaConditionTag size="sm" condition={condition} />}
        </HStack>
        {description ? (
          <LinkifiedText fontSize="sm" color="fg.muted" textAlign="center">
            {description}
          </LinkifiedText>
        ) : null}
        {lore ? (
          <ItemLoreMarkdown fontSize="sm" textAlign="center" w="100%">
            {lore}
          </ItemLoreMarkdown>
        ) : null}
        {primaryActions}
        {showPunchCard && inventoryItem ? (
          <TourPunchList
            item={inventoryItem}
            noun={resolvePunchCountNoun(definition?.detailView)}
          />
        ) : null}
      </VStack>
    </Stack>
  )
}

type BreadcrumbProps = {
  tabLabel: string
  detailTitle: string
  onBack: () => void
}

export function GameStateDetailBreadcrumb({ tabLabel, detailTitle, onBack }: BreadcrumbProps) {
  return (
    <PathBreadcrumb
      pt={3}
      pb={1}
      color="fg.muted"
      size="sm"
      flexShrink={0}
      items={[
        { label: tabLabel, onClick: onBack, icon: <LuChevronLeft /> },
        { label: detailTitle },
      ]}
    />
  )
}
