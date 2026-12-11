# 0254. Site dialogue

**Date:** 2026-12-07
**Status:** Partially superseded by [0256](0256-trip-history-dialogue.md) (decision 6, Trip tab presentation) and [0265](0265-trip-character-cap.md) (roster cap). The rest stands.

## Context

A stop's story posts as centered prose, an alert status, or the site-icon row ([0220](0220-site-narrative-chat.md), [0238](0238-site-system-message.md)). That is place-voice: the narrator or the stop itself. Authors also need person-voice — a named character speaking in chat — without mixing it into listener messages (reactions, mention transforms, item text effects) or inventing a parallel chat path.

A second narrative variant such as `site-dialogue` would overload the System message select and still leave no place to store a roster of speakers. Emitting dialogue as a fake user via `sendChatMessageAsUser` would run it through `MessageService` and plugin transforms.

## Decision

1. **`map.characters` is an optional roster** on the trip map (same document as `keyItems`). Each entry has `id`, `name`, `icon`, optional `imageUrl`, and optional `homeSiteId` (editor grouping only). No 3D model. Cap 16. Schema version stays `1`.
2. **Story beats gain optional `speaker`** (a character id) on both sites and events. When it resolves, the line is dialogue: `narrativeVariant` is ignored. When it is missing or unknown at runtime, the beat falls back to today's prose / `site` / alert behavior so a stale id never drops the sentence. Lint errors on unknown `speaker` and bad `homeSiteId`.
3. **Dialogue posts as a system message**, not a listener row. `beatNarrate` bakes `{ name, icon?, imageUrl? }` onto the `narrate` effect. `narrateMessageMeta` maps that to `meta.type: "dialogue"` and `meta.speaker`. Chat history must not depend on the live map still listing the character.
4. **`SystemMessage` draws a speech bubble**: left-aligned portrait (`imageUrl`, else `icon`), name, rounded bubble body via `ParsedEmojiMessage`. No reactions, no road-sign theme.
5. **Event departure**: spoken departure beats post as dialogue bubbles before the "Back on the road" sign. Only beats without a resolved speaker fill the sign body. Site departure beats already emit `narrate`; a speaker on those becomes a bubble in the same order.
6. **Trip-tab recap** stays one string per visit/departure. Spoken lines are prefixed `Name: ` when that string is built. Event dialogue stays chat-only, like event prose. The Trip tab's presentation of that recap — a portrait beside each spoken line — is [0256](0256-trip-history-dialogue.md). The joined string remains the export text.

## Consequences

- Place-voice (`prose`, alerts, `site`) and person-voice (`dialogue`) stay separate in chat.
- Authors manage speakers once on the map and pick them per beat.
- Clients that do not know `type: "dialogue"` still show the text as an ordinary system message; the portrait fields are ignored.
- Character art is a still for now; a later ADR can add models without changing the chat meta shape.

## See also

- [0220. Site narrative is chat prose, not a road sign](0220-site-narrative-chat.md)
- [0238. Site system messages](0238-site-system-message.md)
- [0245. Unified story beats](0245-story-beats.md)
