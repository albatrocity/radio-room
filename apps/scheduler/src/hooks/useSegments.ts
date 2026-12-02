import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import type { QueryKey } from "@tanstack/react-query"
import { queryKeys } from "../lib/queryClient"
import * as api from "../lib/api"
import { errorBodyMessage } from "../lib/errorBodyMessage"
import type {
  SegmentDTO,
  SegmentFilters,
  CreateSegmentRequest,
  UpdateSegmentRequest,
  SchedulingAdminUserDTO,
} from "@repo/types"
import { toaster } from "../components/ui/toaster"

export type UpdateSegmentMutationVariables = UpdateSegmentRequest & {
  id: string
  /** Used only for optimistic cache when setting `assignedTo` to a user id. */
  optimisticAssignee?: SchedulingAdminUserDTO | null
}

function updateRequestToDtoPatch(variables: UpdateSegmentMutationVariables): Partial<SegmentDTO> {
  const { id: _id, optimisticAssignee, ...req } = variables
  const patch: Partial<SegmentDTO> = {}
  if (req.title !== undefined) patch.title = req.title
  if (req.description !== undefined) patch.description = req.description
  if (req.isRecurring !== undefined) patch.isRecurring = req.isRecurring
  if (req.duration !== undefined) patch.duration = req.duration
  if (req.pluginPreset !== undefined) patch.pluginPreset = req.pluginPreset
  if (req.privatePluginContent !== undefined)
    patch.privatePluginContent = req.privatePluginContent
  if (req.roomSettingsOverride !== undefined) patch.roomSettingsOverride = req.roomSettingsOverride
  if (req.status !== undefined) patch.status = req.status
  if (req.assignedTo !== undefined) {
    patch.assignedTo = req.assignedTo
    if (req.assignedTo === null) {
      patch.assignee = null
    } else if (optimisticAssignee !== undefined) {
      patch.assignee = optimisticAssignee
    }
  }
  return patch
}

/** List cache: patch row or drop it if `filters.status` no longer matches. */
function optimisticSegmentList(
  segments: SegmentDTO[] | undefined,
  segmentId: string,
  patch: Partial<SegmentDTO>,
  filters: SegmentFilters,
): SegmentDTO[] | undefined {
  if (!segments) return segments
  const idx = segments.findIndex((s) => s.id === segmentId)
  if (idx === -1) return segments

  const newStatus = patch.status
  if (
    filters.status !== undefined &&
    newStatus !== undefined &&
    newStatus !== filters.status
  ) {
    return segments.filter((s) => s.id !== segmentId)
  }

  return segments.map((s) => (s.id === segmentId ? { ...s, ...patch } : s))
}

export function useSegments(filters: SegmentFilters = {}) {
  return useQuery({
    queryKey: queryKeys.segments.list(filters),
    queryFn: () => api.fetchSegments(filters),
  })
}

export function useSegment(id: string) {
  return useQuery({
    queryKey: queryKeys.segments.detail(id),
    queryFn: () => api.fetchSegment(id),
    enabled: !!id,
  })
}

export function useCreateSegment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (data: CreateSegmentRequest) => api.createSegment(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.segments.all })
      toaster.create({ title: "Segment created", type: "success" })
    },
    onError: () => {
      toaster.create({ title: "Failed to create segment", type: "error" })
    },
  })
}

type UpdateSegmentContext = {
  previousListQueries: [QueryKey, SegmentDTO[] | undefined][]
  detailKey: ReturnType<typeof queryKeys.segments.detail>
  previousDetail: SegmentDTO | undefined
}

export function useUpdateSegment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, optimisticAssignee: _a, ...data }: UpdateSegmentMutationVariables) =>
      api.updateSegment(id, data),
    onMutate: async (variables): Promise<UpdateSegmentContext> => {
      await queryClient.cancelQueries({ queryKey: queryKeys.segments.all })

      const allCached = queryClient.getQueriesData<SegmentDTO[]>({
        queryKey: queryKeys.segments.all,
      })

      const previousListQueries: [QueryKey, SegmentDTO[] | undefined][] = []
      for (const [queryKey, data] of allCached) {
        if (!Array.isArray(queryKey) || queryKey[1] !== "list") continue
        previousListQueries.push([queryKey, data])
      }

      const detailKey = queryKeys.segments.detail(variables.id)
      const previousDetail = queryClient.getQueryData<SegmentDTO>(detailKey)

      const patch = updateRequestToDtoPatch(variables)

      for (const [queryKey, data] of previousListQueries) {
        const filters = (Array.isArray(queryKey) ? queryKey[2] : {}) as SegmentFilters
        const next = optimisticSegmentList(data, variables.id, patch, filters)
        queryClient.setQueryData(queryKey, next)
      }

      queryClient.setQueryData<SegmentDTO>(detailKey, (old) =>
        old ? { ...old, ...patch } : old,
      )

      return { previousListQueries, detailKey, previousDetail }
    },
    onError: (_err, _variables, context) => {
      if (context?.previousListQueries) {
        for (const [queryKey, data] of context.previousListQueries) {
          queryClient.setQueryData(queryKey, data)
        }
      }
      if (context?.detailKey !== undefined) {
        queryClient.setQueryData(context.detailKey, context.previousDetail)
      }
      toaster.create({ title: "Failed to update segment", type: "error" })
    },
    onSettled: (_data, _err, variables) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.segments.all })
      queryClient.invalidateQueries({ queryKey: queryKeys.shows.all })
      if (variables) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.segments.detail(variables.id),
        })
      }
    },
  })
}

/** Upload (`file`) or clear (`file: null`) the segment image; writes the returned segment into the detail cache. */
export function useSetSegmentImage() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, file }: { id: string; file: File | null }) => {
      try {
        return file ? await api.uploadSegmentImage(id, file) : await api.clearSegmentImage(id)
      } catch (e) {
        throw new Error(await errorBodyMessage(e))
      }
    },
    onSuccess: (segment) => {
      queryClient.setQueryData(queryKeys.segments.detail(segment.id), segment)
      queryClient.invalidateQueries({ queryKey: queryKeys.segments.all })
    },
  })
}

/** Upload (`file`) or clear (`file: null`) the segment theme audio (ADR 0242). */
export function useSetSegmentThemeAudio() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, file }: { id: string; file: File | null }) => {
      try {
        return file
          ? await api.uploadSegmentThemeAudio(id, file)
          : await api.clearSegmentThemeAudio(id)
      } catch (e) {
        throw new Error(await errorBodyMessage(e))
      }
    },
    onSuccess: (segment) => {
      queryClient.setQueryData(queryKeys.segments.detail(segment.id), segment)
      queryClient.invalidateQueries({ queryKey: queryKeys.segments.all })
    },
  })
}

export function useDeleteSegment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.deleteSegment(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.segments.all })
      toaster.create({ title: "Segment deleted", type: "success" })
    },
    onError: () => {
      toaster.create({ title: "Failed to delete segment", type: "error" })
    },
  })
}
