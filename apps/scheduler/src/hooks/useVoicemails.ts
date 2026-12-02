import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { ListVoicemailsResponse } from "@repo/types"

import { fetchVoicemails, hideVoicemail } from "../lib/api"
import { errorBodyMessage } from "../lib/errorBodyMessage"
import { queryKeys } from "../lib/queryClient"
import { toaster } from "../components/ui/toaster"

/**
 * Voicemails received in `[from, to)` (ADR 0241). Rows carry presigned GET
 * URLs (4h), so the list is refetched on mount rather than served stale.
 */
export function useVoicemails(from: Date, to: Date, enabled: boolean) {
  const fromIso = from.toISOString()
  const toIso = to.toISOString()
  return useQuery({
    queryKey: queryKeys.voicemails.list(fromIso, toIso),
    queryFn: async () => {
      try {
        return await fetchVoicemails(from, to)
      } catch (e) {
        throw new Error(await errorBodyMessage(e))
      }
    },
    enabled,
    staleTime: 0,
    retry: false,
  })
}

export function useHideVoicemail() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => hideVoicemail(id),
    onSuccess: (_data, id) => {
      // Drop the row from every cached window instead of refetching.
      queryClient.setQueriesData<ListVoicemailsResponse>(
        { queryKey: queryKeys.voicemails.all },
        (prev) => (prev ? { ...prev, items: prev.items.filter((row) => row.id !== id) } : prev),
      )
    },
    onError: async (e) => {
      toaster.create({
        title: "Could not hide voicemail",
        description: await errorBodyMessage(e),
        type: "error",
      })
    },
  })
}
