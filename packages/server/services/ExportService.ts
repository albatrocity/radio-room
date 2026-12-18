import type {
  AppContext,
  RoomExportData,
  RoomExportInfo,
  ExportFormat,
  RoomExportMarkdownOptions,
} from "@repo/types"
import type { QueueItem } from "@repo/types/Queue"
import {
  findRoom,
  getRoomPlaylist,
  getMessages,
  getRoomUsers,
  getQueue,
  getAllRoomReactions,
  removeSensitiveRoomAttributes,
  getRoomUserHistory,
  getUsersByIds,
} from "../operations/data"
import { getPollHistoryEntries } from "../operations/data/polls"
import { loadFeedbackExportData } from "../operations/feedback/loadFeedbackExportData"
import {
  getListeningTransportCounts,
  shouldSnapshotListeningTransports,
} from "../operations/room/listeningTransportStats"
import { formatRoomExportAsMarkdown } from "../lib/markdownFormatter"

/**
 * Service for exporting room data in various formats.
 * Aggregates data from all sources and supports plugin augmentation.
 */
export class ExportService {
  constructor(private context: AppContext) {}

  /**
   * Export room data in the specified format.
   * @param roomId - The room to export
   * @param format - Output format (json or markdown)
   * @param markdownOptions - Optional YAML frontmatter overrides (markdown only)
   * @returns Formatted export data as string
   */
  async exportRoom(
    roomId: string,
    format: ExportFormat,
    markdownOptions?: RoomExportMarkdownOptions,
  ): Promise<string> {
    // Build the canonical export data
    const exportData = await this.buildExportData(roomId)

    // Let plugins augment the export
    const pluginAugmentations = await this.getPluginAugmentations(roomId, exportData)
    this.applyPluginAugmentations(exportData, pluginAugmentations)

    // Format based on requested output
    if (format === "markdown") {
      return formatRoomExportAsMarkdown(
        exportData,
        pluginAugmentations.markdownSections,
        this.context.pluginRegistry,
        roomId,
        markdownOptions,
      )
    }

    // JSON format - return the data as-is
    return JSON.stringify(exportData, null, 2)
  }

  /**
   * Markdown export using a curated playlist instead of the live Redis playlist.
   * Other sections (chat, queue, reactions, etc.) still come from the room.
   */
  async exportRoomMarkdownWithPlaylist(
    roomId: string,
    playlistOverride: QueueItem[],
    markdownOptions?: RoomExportMarkdownOptions,
  ): Promise<string> {
    const exportData = await this.buildExportData(roomId, playlistOverride)
    const pluginAugmentations = await this.getPluginAugmentations(roomId, exportData)
    this.applyPluginAugmentations(exportData, pluginAugmentations)
    return formatRoomExportAsMarkdown(
      exportData,
      pluginAugmentations.markdownSections,
      this.context.pluginRegistry,
      roomId,
      markdownOptions,
    )
  }

  /**
   * Build the canonical room export data structure.
   * @param playlistOverride - When set, used as `playlist` instead of {@link getRoomPlaylist}.
   */
  private async buildExportData(
    roomId: string,
    playlistOverride?: QueueItem[],
  ): Promise<RoomExportData> {
    // Fetch all data in parallel (including user history IDs)
    const [room, playlist, messages, users, queue, reactions, userHistoryIds, pollHistory, feedback] =
      await Promise.all([
      findRoom({ context: this.context, roomId }),
      playlistOverride !== undefined
        ? Promise.resolve(playlistOverride)
        : getRoomPlaylist({ context: this.context, roomId }),
      this.getAllMessages(roomId),
      getRoomUsers({ context: this.context, roomId }),
      getQueue({ context: this.context, roomId }),
      getAllRoomReactions({ context: this.context, roomId }),
      getRoomUserHistory({ context: this.context, roomId }),
      getPollHistoryEntries({ context: this.context, roomId, limit: 100 }),
      loadFeedbackExportData({ context: this.context, roomId }),
    ])

    if (!room) {
      throw new Error(`Room ${roomId} not found`)
    }

    // Lookup user data for all users in history
    const userHistoryRaw = await getUsersByIds({ context: this.context, userIds: userHistoryIds })
    // ADR 0194: omit users with excludeFromRoomExport personas (e.g. ephemeral sons).
    const usersForExport = users.filter(
      (u) => !u.personas?.some((p) => p.excludeFromRoomExport),
    )
    const userHistory = userHistoryRaw.filter(
      (u) => !u.personas?.some((p) => p.excludeFromRoomExport),
    )

    // Build room info (exclude sensitive data)
    const sanitizedRoom = removeSensitiveRoomAttributes(room)
    const roomInfo: RoomExportInfo = {
      id: sanitizedRoom.id,
      title: sanitizedRoom.title,
      description: sanitizedRoom.extraInfo,
      type: sanitizedRoom.type,
      createdAt: sanitizedRoom.createdAt,
      creator: sanitizedRoom.creator,
    }

    const listeningTransportSnapshot = shouldSnapshotListeningTransports(room)
      ? await getListeningTransportCounts(this.context, roomId)
      : undefined

    return {
      exportedAt: new Date().toISOString(),
      room: roomInfo,
      users: usersForExport,
      userHistory,
      playlist,
      chat: messages,
      queue,
      reactions: reactions || { message: {}, track: {} },
      polls: pollHistory,
      feedback,
      ...(listeningTransportSnapshot ? { listeningTransportSnapshot } : {}),
    }
  }

  /**
   * Get all messages for a room (with higher limit for export).
   */
  private async getAllMessages(roomId: string) {
    // Fetch a large batch for export purposes
    return getMessages({
      context: this.context,
      roomId,
      offset: 0,
      size: 10000, // Large limit for export
    })
  }

  /**
   * Fold plugin export data into the room export.
   * Polls a plugin already recorded in its markdown are dropped from `polls` (ADR 0271).
   */
  private applyPluginAugmentations(
    exportData: RoomExportData,
    pluginAugmentations: {
      data: Record<string, unknown>
      omitPollIds: string[]
    },
  ): void {
    if (Object.keys(pluginAugmentations.data).length > 0) {
      exportData.pluginExports = pluginAugmentations.data
    }
    if (pluginAugmentations.omitPollIds.length > 0) {
      const omit = new Set(pluginAugmentations.omitPollIds)
      exportData.polls = exportData.polls.filter((entry) => !omit.has(entry.poll.id))
    }
  }

  private async getPluginAugmentations(
    roomId: string,
    exportData: RoomExportData,
  ): Promise<{ data: Record<string, unknown>; markdownSections: string[]; omitPollIds: string[] }> {
    const pluginData: Record<string, unknown> = {}
    const markdownSections: string[] = []
    const omitPollIds: string[] = []

    // Get the plugin registry
    const registry = this.context.pluginRegistry
    if (!registry) {
      return { data: pluginData, markdownSections, omitPollIds }
    }

    // Get all active plugins for this room
    const debugInfo = registry.getDebugInfo()
    const roomPlugins = debugInfo.rooms?.[roomId]?.activePlugins || []

    // Call augmentRoomExport on each plugin that implements it
    for (const pluginName of roomPlugins) {
      try {
        const augmentation = await registry.callPluginExportAugmentation(
          roomId,
          pluginName,
          exportData,
        )
        if (augmentation) {
          if (augmentation.data) {
            pluginData[pluginName] = augmentation.data
          }
          if (augmentation.markdownSections) {
            markdownSections.push(...augmentation.markdownSections)
          }
          if (augmentation.omitPollIds) {
            omitPollIds.push(...augmentation.omitPollIds)
          }
        }
      } catch (error) {
        console.error(`[ExportService] Error calling augmentRoomExport for ${pluginName}:`, error)
      }
    }

    return { data: pluginData, markdownSections, omitPollIds }
  }
}
