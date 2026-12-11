import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import * as api from "../lib/api"
import { queryKeys } from "../lib/queryClient"
import { toaster } from "../components/ui/toaster"

export function useTripMaps() {
  return useQuery({
    queryKey: queryKeys.tripMaps.list(),
    queryFn: () => api.fetchTripMaps(),
    staleTime: 60_000,
  })
}

export function useSaveShowSegmentTripMap(showId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      showSegmentId,
      tripMapId,
    }: {
      showSegmentId: string
      tripMapId: string
    }) => api.setShowSegmentTripMap(showSegmentId, tripMapId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.shows.detail(showId) })
      toaster.create({ title: "Road trip map attached", type: "success" })
    },
    onError: (error: Error) => {
      toaster.create({
        title: "Failed to attach road trip map",
        description: error.message,
        type: "error",
      })
    },
  })
}

export function useClearShowSegmentTripMap(showId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (showSegmentId: string) => api.clearShowSegmentTripMap(showSegmentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.shows.detail(showId) })
      toaster.create({ title: "Road trip map cleared", type: "success" })
    },
    onError: (error: Error) => {
      toaster.create({
        title: "Failed to clear road trip map",
        description: error.message,
        type: "error",
      })
    },
  })
}
