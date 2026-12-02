# 0243. Game Studio saved Navidrome login

**Date:** 2026-12-02
**Status:** Accepted

## Context

Game Studio's Live library source reads `NAVIDROME_*` or the Media Bridge daemon config ([0230](0230-studio-navidrome-snapshot.md) decision 1). Designers want to set that one URL from the studio header, the same way they already point at a `navidrome.db`. A list of saved libraries is not needed.

## Decision

1. **One saved live login.** `~/.config/listening-room-bridge/studio-library.json` holds at most one `{ url, user, password }` beside the mode and database path. Saving replaces it. `live: null` clears it. Trip map JSON still has no credentials.
2. **Resolution order.** Live Subsonic uses the saved login, then `NAVIDROME_URL` / `NAVIDROME_USER` / `NAVIDROME_PASSWORD`, then the daemon's `config.json`. A saved login shadows the other two until it is cleared.
3. **The password stays on the designer machine.** `GET /records/source` returns the URL, username, whether a login is saved, and which source is active (`saved`, `env`, or `daemon`). It does not return the password. `PUT /records/source` accepts the login; an omitted or blank password keeps the saved one.
4. **The header edits it in a popover.** Game Studio's Live control opens one connection form. There is no profile list.
5. **The rest of [0230](0230-studio-navidrome-snapshot.md) stands.** File mode, `album.id` pick ids, and room runtime are unchanged. This replaces decision 1's sentence about where the live login comes from, and extends decisions 3 and 7 so the same file and header also hold that login.

## Consequences

- A designer can point Live at a Navidrome server without editing `.env`. The password is plaintext in `studio-library.json`, the same local file trust as the daemon's Navidrome password.
- A saved login hides a working env or daemon login until Clear. Album ids still belong to one server, so picks from one library do not resolve on another.
- The status can show a URL that came from the environment. Saving that URL still requires typing the password; the bridge does not send it to the browser.

## See also

- [0230. Game Studio Navidrome snapshot](0230-studio-navidrome-snapshot.md)
- `apps/studio-bridge/src/recordLibrarySource.ts`
- `apps/game-studio/src/components/studio/RecordLibrarySourceControl.tsx`
