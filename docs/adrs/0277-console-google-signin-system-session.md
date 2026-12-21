# 0277. Console Google sign-in uses the system authentication session

**Date:** 2026-12-21
**Status:** Accepted

## Context

Platform admins sign in with Better Auth Google OAuth ([0016](0016-better-auth-with-drizzle-for-platform-authentication.md)). Most of those accounts use a passkey. The native console ([0275](0275-native-broadcast-console-runtime-modes.md)) first hosted Google sign-in in a `WKWebView`. macOS gives the platform passkey authenticator to Safari and `ASWebAuthenticationSession`, not to an embedded web view. Google then falls through to a Bluetooth phone prompt and fails with "Something went wrong."

`ASWebAuthenticationSession` can finish the passkey, but its cookies stay in the browser session. The console still needs the Better Auth session cookie for `POST /rooms` and the room web view.

## Decision

1. **System session** — Console Google sign-in makes a random verifier and opens `{webBaseURL}/console-auth?challenge={sha256 of the verifier}` in `ASWebAuthenticationSession`. The existing web login page handles Google and email. Passkeys run in the system browser session.

2. **Handoff** — After a platform-admin session exists, `/console-auth` calls `POST /api/console-auth/handoff` with the challenge. The API stores the Better Auth session cookie and the challenge in Redis for 60 seconds under a single-use code and returns that code. The page redirects to `club.listeningroom.console://signed-in?code=…`.

3. **Redeem** — The console calls `POST /api/console-auth/redeem` with the code and the verifier. The API deletes the code, checks that the verifier matches the challenge, and sets the same Better Auth session cookie on the response. The console then uses that cookie exactly as it does after email sign-in.

4. **Scope** — These endpoints exist only to move an already-authenticated admin session into the native app. They do not create accounts, skip `requireAdmin`, or replace Better Auth.

## Consequences

- Passkey Google sign-in works on the DJ Mac.
- The operator briefly leaves the console for the system sign-in sheet.
- A leaked handoff code is useless without the verifier, which never leaves the console. Another app that claims the callback scheme cannot redeem it.
- A code also works only once and for 60 seconds. A failed redeem uses it up.
- Email/password sign-in inside the console stays available as a fallback.

## See also

- [0016](0016-better-auth-with-drizzle-for-platform-authentication.md)
- [0275](0275-native-broadcast-console-runtime-modes.md)
