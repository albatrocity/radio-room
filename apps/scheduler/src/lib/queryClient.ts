import { QueryClient } from "@tanstack/react-query"

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
})

export const queryKeys = {
  shows: {
    all: ["shows"] as const,
    list: (filters?: Record<string, unknown>) => ["shows", "list", filters] as const,
    detail: (id: string) => ["shows", "detail", id] as const,
  },
  segments: {
    all: ["segments"] as const,
    list: (filters?: Record<string, unknown>) => ["segments", "list", filters] as const,
    detail: (id: string) => ["segments", "detail", id] as const,
  },
  tags: {
    all: ["tags"] as const,
    list: (type?: string) => ["tags", "list", type] as const,
  },
  schedulingAdmins: {
    all: ["scheduling", "admins"] as const,
    list: () => ["scheduling", "admins", "list"] as const,
  },
  spotifySearch: {
    all: ["spotify", "search"] as const,
    query: (q: string) => ["spotify", "search", q] as const,
  },
  tripMaps: {
    all: ["trip-maps"] as const,
    list: () => ["trip-maps", "list"] as const,
  },
  pluginSchemas: {
    all: ["plugin-schemas"] as const,
  },
  voicemails: {
    all: ["voicemails"] as const,
    list: (from: string, to: string) => ["voicemails", "list", from, to] as const,
  },
  newsletter: {
    all: ["newsletter"] as const,
    issues: () => ["newsletter", "issues"] as const,
    issue: (id: string) => ["newsletter", "issues", id] as const,
    subscribers: () => ["newsletter", "subscribers"] as const,
  },
} as const
