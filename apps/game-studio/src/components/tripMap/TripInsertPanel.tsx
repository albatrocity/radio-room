import { Button, Field, HStack, Input, Stack, Text } from "@chakra-ui/react"
import { useState } from "react"
import { GENERIC_SITE_PRESETS, isDestination, type SitePreset } from "@repo/road-trip-map"
import {
  EVENT_STARTER_BUTTONS,
  siteSlugFromName,
  type InsertPlacement,
} from "../../tripMap/tripMapDraft"

/**
 * What can be added at a mile: a blank site (named here), a site from a saved
 * map, a site preset, an event starter, and (from the timeline) a branch. Shared by
 * the board's gap "+ Insert" popover and the timeline diagram's click menu.
 */
export type TripInsertActions = {
  /** Returns an error message to show, or null once the site is added. */
  onInsertBlankSite: (
    input: { name: string; slug: string },
    placement: InsertPlacement,
  ) => string | null
  onInsertSitePreset: (preset: SitePreset, placement: InsertPlacement) => void
  /** Opens the saved-map picker (ADR 0296); the site is added from there. */
  onInsertSavedSite: (placement: InsertPlacement) => void
  onInsertEvent: (starterId: string, placement: InsertPlacement) => void
  /** Only where a fork can start here (the timeline). */
  onInsertBranch?: (placement: InsertPlacement) => void
}

const NON_DEST_SITE_PRESETS = GENERIC_SITE_PRESETS.filter((p) => !isDestination(p.site))
const MILE_EVENT_STARTERS = EVENT_STARTER_BUTTONS.filter((p) => !p.fuel)

function round1(value: number): string {
  return (Math.round(value * 10) / 10).toString()
}

export function TripInsertPanel({
  placement,
  contextLabel,
  canInsertSite,
  siteBlockedReason,
  actions,
  onDone,
}: {
  placement: InsertPlacement & { mile: number }
  /** Shown after the mile, e.g. the layer the new stop joins. */
  contextLabel?: string
  canInsertSite: boolean
  siteBlockedReason?: string
  actions: TripInsertActions
  /** Called after anything is inserted, to close the surrounding popover. */
  onDone: () => void
}) {
  const [showBlankForm, setShowBlankForm] = useState(false)
  const [name, setName] = useState("")
  const [slug, setSlug] = useState("")
  const [slugTouched, setSlugTouched] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <Stack gap="2">
      <Text fontSize="xs" fontWeight="semibold">
        Insert at mile {round1(placement.mile)}
        {contextLabel ? (
          <Text as="span" fontWeight="normal" color="purple.fg">
            {" "}
            · in {contextLabel}
          </Text>
        ) : null}
      </Text>

      {!canInsertSite && siteBlockedReason ? (
        <Text fontSize="xs" color="orange.fg">
          {siteBlockedReason}
        </Text>
      ) : null}

      {showBlankForm ? (
        <Stack gap="2" borderWidth="1px" borderRadius="sm" p="2">
          <Field.Root>
            <Field.Label fontSize="xs">Site name</Field.Label>
            <Input
              size="xs"
              autoFocus
              maxLength={60}
              value={name}
              onChange={(e) => {
                const val = e.target.value
                setName(val)
                if (!slugTouched) setSlug(siteSlugFromName(val))
                setError(null)
              }}
            />
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Slug</Field.Label>
            <Input
              size="xs"
              maxLength={64}
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value)
                setSlugTouched(true)
                setError(null)
              }}
            />
          </Field.Root>
          {error ? (
            <Text fontSize="xs" color="red.fg">
              {error}
            </Text>
          ) : null}
          <HStack justify="flex-end" gap="1">
            <Button size="2xs" variant="ghost" onClick={() => setShowBlankForm(false)}>
              Back
            </Button>
            <Button
              size="2xs"
              colorPalette="green"
              onClick={() => {
                const err = actions.onInsertBlankSite({ name, slug }, placement)
                if (err) setError(err)
                else onDone()
              }}
            >
              Add site
            </Button>
          </HStack>
        </Stack>
      ) : (
        <>
          <Text fontSize="xs" color="fg.muted">
            Sites
          </Text>
          <HStack gap="1" flexWrap="wrap">
            <Button
              size="2xs"
              variant="outline"
              disabled={!canInsertSite}
              onClick={() => setShowBlankForm(true)}
            >
              + Blank site
            </Button>
            <Button
              size="2xs"
              variant="outline"
              disabled={!canInsertSite}
              onClick={() => {
                actions.onInsertSavedSite(placement)
                onDone()
              }}
            >
              📚 From a saved map…
            </Button>
            {NON_DEST_SITE_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                size="2xs"
                variant="subtle"
                disabled={!canInsertSite}
                onClick={() => {
                  actions.onInsertSitePreset(preset, placement)
                  onDone()
                }}
              >
                {preset.site.icon} {preset.label}
              </Button>
            ))}
          </HStack>

          <Text fontSize="xs" color="fg.muted" mt="1">
            Events
          </Text>
          <HStack gap="1" flexWrap="wrap">
            {MILE_EVENT_STARTERS.map((preset) => (
              <Button
                key={preset.id}
                size="2xs"
                variant="subtle"
                title={preset.help}
                onClick={() => {
                  actions.onInsertEvent(preset.id, placement)
                  onDone()
                }}
              >
                {preset.icon} {preset.label}
              </Button>
            ))}
          </HStack>

          {actions.onInsertBranch ? (
            <>
              <Text fontSize="xs" color="fg.muted" mt="1">
                Roads
              </Text>
              <HStack gap="1" flexWrap="wrap">
                <Button
                  size="2xs"
                  variant="outline"
                  onClick={() => {
                    actions.onInsertBranch?.(placement)
                    onDone()
                  }}
                >
                  🛣️ Branch from here
                </Button>
              </HStack>
            </>
          ) : null}
        </>
      )}
    </Stack>
  )
}
