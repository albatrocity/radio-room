import { emitToSocket } from "../actors/socketActor"
import { toaster } from "../components/ui/toaster"
import { subscribeForSocketResult } from "./subscribeForSocketResult"

type PluginActionResult = {
  success: boolean
  message?: string
  action?: string
  pluginName?: string
  data?: unknown
}

/**
 * Dispatch `EXECUTE_PLUGIN_ACTION` and wait for `PLUGIN_ACTION_RESULT`.
 * Shop detail Buy and plugin `ButtonTemplateComponent` share this ack path.
 * Stamped `action` / `pluginName` (ADR 0257) must match when present.
 */
export function emitPluginAction(
  pluginName: string,
  action: string,
  options?: {
    params?: Record<string, unknown>
    /** When false, skip the success/error toaster (e.g. silent hostBoard fetch). */
    toast?: boolean
    onSettled?: (data: PluginActionResult) => void
    onTimeout?: () => void
  },
): () => void {
  const toast = options?.toast !== false
  const id = `plugin-action-${pluginName}-${action}-${Date.now()}`
  const cancel = subscribeForSocketResult<PluginActionResult>({
    id,
    eventType: "PLUGIN_ACTION_RESULT",
    match: (data) =>
      (data.action == null || data.action === action) &&
      (data.pluginName == null || data.pluginName === pluginName),
    onResult: (data) => {
      options?.onSettled?.(data)
      if (toast) {
        toaster.create({
          title: data.success ? "Success" : "Error",
          description: data.message || (data.success ? "Action completed" : "Action failed"),
          type: data.success ? "success" : "error",
        })
      }
    },
    onTimeout: options?.onTimeout,
    toastTimeout: toast,
  })
  emitToSocket("EXECUTE_PLUGIN_ACTION", {
    pluginName,
    action,
    ...(options?.params != null && Object.keys(options.params).length > 0
      ? { params: options.params }
      : {}),
  })
  return cancel
}
