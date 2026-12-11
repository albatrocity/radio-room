"use client"

import { Button, HStack, Input, Stack, Text } from "@chakra-ui/react"
import { useRef, useState } from "react"
import {
  clearBrowserNavidromeLibrary,
  loadBrowserNavidromeFile,
  useBrowserNavidromeStatus,
} from "../../studio/browserNavidromeLibrary"

function statusLine(
  status: ReturnType<typeof useBrowserNavidromeStatus>,
  busy: boolean,
): string {
  if (busy) return "Opening database…"
  if (status.ok && typeof status.albumCount === "number") {
    const n = status.albumCount
    const name = status.fileName ? ` · ${status.fileName}` : ""
    return `${n} album${n === 1 ? "" : "s"}${name}`
  }
  if (status.error) return status.error
  return "Load a navidrome.db snapshot"
}

/**
 * Hosted-maps control: pick a checkpointed navidrome.db into sql.js (ADR 0264).
 */
export function BrowserNavidromeControl() {
  const status = useBrowserNavidromeStatus()
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const onPick = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      await loadBrowserNavidromeFile(file)
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ""
    }
  }

  return (
    <Stack gap="1" align="flex-end" maxW="sm">
      <HStack gap="2" wrap="wrap" justify="flex-end">
        <Input
          ref={inputRef}
          type="file"
          accept=".db,application/x-sqlite3,application/vnd.sqlite3"
          display="none"
          onChange={(e) => void onPick(e.target.files?.[0])}
        />
        <Button
          size="sm"
          variant="outline"
          loading={busy}
          onClick={() => inputRef.current?.click()}
        >
          Load navidrome.db
        </Button>
        {status.ok || status.fileName ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => clearBrowserNavidromeLibrary()}
          >
            Clear
          </Button>
        ) : null}
      </HStack>
      <Text fontSize="xs" color={status.ok ? "fg.muted" : status.error ? "red.fg" : "fg.muted"}>
        {statusLine(status, busy)}
      </Text>
      {status.largeFileWarning ? (
        <Text fontSize="xs" color="fg.muted">
          Large file — this tab may use a lot of memory.
        </Text>
      ) : null}
      <Text fontSize="xs" color="fg.muted">
        Copy the DB after a Navidrome checkpoint. Stays in this tab only.
      </Text>
    </Stack>
  )
}
