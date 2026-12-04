"use client"

import { Button, Field, HStack, Input, Popover, Stack, Text } from "@chakra-ui/react"
import { useCallback, useEffect, useState } from "react"
import {
  browseRecordLibraryPath,
  getRecordLibrarySource,
  setRecordLibrarySource,
  type StudioRecordLibraryConnection,
  type StudioRecordLibrarySource,
} from "../../studio/bridgeClient"
import { studioBridgeUrl } from "../../tripMap/tripMapDraft"

function hostLabel(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

function statusLine(source: StudioRecordLibrarySource | null, busy: string | null): string {
  if (busy) return busy
  if (!source) return "Checking library…"
  if (source.mode === "live") {
    if (!source.ok) return source.error ?? "Live Navidrome unavailable"
    const host = hostLabel(source.connection?.url ?? null)
    return host ? `Live · ${host}` : "Live Navidrome"
  }
  if (!source.ok) return source.error ?? "Database unavailable"
  if (typeof source.albumCount === "number") {
    return `${source.albumCount} album${source.albumCount === 1 ? "" : "s"}`
  }
  return "Database ready"
}

function connectionHint(connection: StudioRecordLibraryConnection | undefined): string {
  if (connection?.saved) return "Saved on this machine. Leave the password blank to keep it."
  if (connection?.source === "env") {
    return "Using NAVIDROME_* from the environment. Enter the password to save a login here."
  }
  if (connection?.source === "daemon") {
    return "Using the Media Bridge daemon config. Enter the password to save a login here."
  }
  return "URL, username, and password for this machine's one live library."
}

export function RecordLibrarySourceControl() {
  const bridge = studioBridgeUrl()
  const [source, setSource] = useState<StudioRecordLibrarySource | null>(null)
  const [pathDraft, setPathDraft] = useState("")
  const [urlDraft, setUrlDraft] = useState("")
  const [userDraft, setUserDraft] = useState("")
  const [passwordDraft, setPasswordDraft] = useState("")
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const next = await getRecordLibrarySource(bridge)
      setSource(next)
      if (next.path) setPathDraft(next.path)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load library source")
    }
  }, [bridge])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const apply = async (
    mode: "live" | "file",
    extra?: { path?: string | null; live?: { url: string; user: string; password?: string } | null },
  ) => {
    setBusy(
      mode === "file"
        ? "Opening database…"
        : extra?.live === undefined
          ? "Switching to live…"
          : extra.live === null
            ? "Clearing connection…"
            : "Saving connection…",
    )
    setError(null)
    try {
      const next = await setRecordLibrarySource(bridge, {
        mode,
        ...(extra?.path !== undefined ? { path: extra.path } : {}),
        ...(extra?.live !== undefined ? { live: extra.live } : {}),
      })
      setSource(next)
      if (next.path) setPathDraft(next.path)
      if (!next.ok && next.error) setError(next.error)
      return next
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch library source")
      await refresh()
      return null
    } finally {
      setBusy(null)
    }
  }

  const choose = async () => {
    setBusy("Choose a file…")
    setError(null)
    try {
      const result = await browseRecordLibraryPath(bridge)
      if ("cancelled" in result) return
      setPathDraft(result.path)
      setBusy(null)
      await apply("file", { path: result.path })
    } catch (err) {
      setError(err instanceof Error ? err.message : "File chooser failed")
    } finally {
      setBusy(null)
    }
  }

  const switchToFile = () => {
    const path = pathDraft.trim() || source?.path || null
    if (path) {
      void apply("file", { path })
      return
    }
    setSource((prev) => ({
      mode: "file",
      path: prev?.path ?? null,
      ok: false,
      error: "Choose a navidrome.db file",
      connection: prev?.connection ?? { url: null, user: null, saved: false, source: null },
    }))
    setError(null)
  }

  const saveConnection = async () => {
    if (!source?.connection?.saved && !passwordDraft) {
      setError("Password is required to save a connection")
      return
    }
    const next = await apply("live", {
      live: {
        url: urlDraft.trim(),
        user: userDraft.trim(),
        ...(passwordDraft ? { password: passwordDraft } : {}),
      },
    })
    if (next?.connection?.saved) {
      setPasswordDraft("")
      setOpen(false)
    }
  }

  const clearConnection = async () => {
    const next = await apply("live", { live: null })
    if (next) {
      setUrlDraft(next.connection?.url ?? "")
      setUserDraft(next.connection?.user ?? "")
      setPasswordDraft("")
      setOpen(false)
    }
  }

  const mode = source?.mode ?? "live"
  const [fileOpen, setFileOpen] = useState(false)

  const handleSwitchToFile = () => {
    switchToFile()
    if (!pathDraft.trim()) setFileOpen(true)
  }

  const applyFile = async () => {
    const trimmed = pathDraft.trim()
    if (!trimmed) return
    const next = await apply("file", { path: trimmed })
    if (next?.ok) setFileOpen(false)
  }

  return (
    <HStack gap="2" align="center" wrap="wrap" justify="flex-end">
      <HStack gap="1">
        <Button
          size="xs"
          variant={mode === "live" ? "subtle" : "ghost"}
          aria-pressed={mode === "live"}
          disabled={!!busy}
          onClick={() => void apply("live")}
        >
          Live
        </Button>
        <Button
          size="xs"
          variant={mode === "file" ? "subtle" : "ghost"}
          aria-pressed={mode === "file"}
          disabled={!!busy}
          onClick={handleSwitchToFile}
        >
          Database
        </Button>
        {mode === "live" ? (
          <Popover.Root
            open={open}
            onOpenChange={(details) => {
              setOpen(details.open)
              if (details.open) {
                setUrlDraft(source?.connection?.url ?? "")
                setUserDraft(source?.connection?.user ?? "")
                setPasswordDraft("")
                setError(null)
              }
            }}
            positioning={{ placement: "bottom-end" }}
          >
            <Popover.Trigger asChild>
              <Button size="xs" variant="outline" disabled={!!busy}>
                Connection
              </Button>
            </Popover.Trigger>
            <Popover.Positioner>
              <Popover.Content p="3" minW="280px">
                <Stack gap="2">
                  <Field.Root>
                    <Field.Label fontSize="xs">URL</Field.Label>
                    <Input
                      size="sm"
                      value={urlDraft}
                      placeholder="http://localhost:4533"
                      aria-label="Navidrome URL"
                      autoComplete="off"
                      onChange={(event) => setUrlDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void saveConnection()
                      }}
                    />
                  </Field.Root>
                  <Field.Root>
                    <Field.Label fontSize="xs">Username</Field.Label>
                    <Input
                      size="sm"
                      value={userDraft}
                      aria-label="Navidrome username"
                      autoComplete="off"
                      onChange={(event) => setUserDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void saveConnection()
                      }}
                    />
                  </Field.Root>
                  <Field.Root>
                    <Field.Label fontSize="xs">Password</Field.Label>
                    <Input
                      size="sm"
                      type="password"
                      value={passwordDraft}
                      placeholder={source?.connection?.saved ? "Saved" : ""}
                      aria-label="Navidrome password"
                      autoComplete="off"
                      onChange={(event) => setPasswordDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void saveConnection()
                      }}
                    />
                    <Field.HelperText fontSize="xs">{connectionHint(source?.connection)}</Field.HelperText>
                  </Field.Root>
                  {error ? (
                    <Text fontSize="xs" color="fg.error">
                      {error}
                    </Text>
                  ) : null}
                  <HStack justify="space-between">
                    {source?.connection?.saved ? (
                      <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => void clearConnection()}>
                        Clear
                      </Button>
                    ) : (
                      <span />
                    )}
                    <Button size="sm" disabled={!!busy} onClick={() => void saveConnection()}>
                      Save
                    </Button>
                  </HStack>
                </Stack>
              </Popover.Content>
            </Popover.Positioner>
          </Popover.Root>
        ) : (
          <Popover.Root
            open={fileOpen}
            onOpenChange={(details) => setFileOpen(details.open)}
            positioning={{ placement: "bottom-end" }}
          >
            <Popover.Trigger asChild>
              <Button size="xs" variant="outline" disabled={!!busy}>
                File…
              </Button>
            </Popover.Trigger>
            <Popover.Positioner>
              <Popover.Content p="3" minW="320px">
                <Stack gap="2">
                  <Field.Root>
                    <Field.Label fontSize="xs">Database path</Field.Label>
                    <Input
                      size="sm"
                      value={pathDraft}
                      onChange={(e) => setPathDraft(e.target.value)}
                      placeholder="/path/to/navidrome.db"
                      aria-label="Navidrome database path"
                      disabled={!!busy}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void applyFile()
                      }}
                    />
                  </Field.Root>
                  {error ? (
                    <Text fontSize="xs" color="fg.error">
                      {error}
                    </Text>
                  ) : null}
                  <HStack justify="space-between">
                    <Button size="xs" variant="outline" disabled={!!busy} onClick={() => void choose()}>
                      Choose…
                    </Button>
                    <Button
                      size="xs"
                      disabled={!!busy || !pathDraft.trim()}
                      onClick={() => void applyFile()}
                    >
                      Use
                    </Button>
                  </HStack>
                </Stack>
              </Popover.Content>
            </Popover.Positioner>
          </Popover.Root>
        )}
      </HStack>
      <Text fontSize="xs" color={error ? "fg.error" : "fg.muted"} whiteSpace="nowrap">
        {error ?? statusLine(source, busy)}
      </Text>
    </HStack>
  )
}
