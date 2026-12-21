# 0278. Console room web view is optional

**Date:** 2026-12-21
**Status:** Accepted

## Context

[ADR 0275](0275-native-broadcast-console-runtime-modes.md) loads the room web app in a `WKWebView` beside the native console and injects the platform-admin `clientSession` so the operator is the room admin. That join puts the DJ Mac in the listener list.

Advanced mode on the DJ Mac is often a dedicated audio machine. The operator manages the room from another computer, and the embedded room view costs CPU and memory the broadcast stack needs. A persistent admin session on the DJ Mac is then a phantom listener.

The console still needs a short Socket.IO `LOGIN` as `room.creator` for `LINK_MEDIA_BRIDGE` and `SET_ROOM_SETTINGS`. That control socket must not stay in the room when the web view is off.

## Decision

1. Persist `showRoomView` on the console profile. Default is **off**.
2. When `showRoomView` is off, the console does not create the room `WKWebView`, does not inject room `clientSession` keys, and shows no room pane.
3. When `showRoomView` is off, Bridge link and lobby updates still `LOGIN` for the control action, then disconnect that socket so the DJ Mac leaves `online_users`.
4. When `showRoomView` is on, [0275](0275-native-broadcast-console-runtime-modes.md) point 6 still applies: the web view loads and the operator is the room admin on this Mac.
5. Setup and the console toolbar both expose the toggle. When on, the room sits beside the current console page. Turning it off tears down the web view and disconnects the control socket.

This partially supersedes [0275](0275-native-broadcast-console-runtime-modes.md) point 6. The rest of 0275 stands.

## Consequences

- Advanced mode can run the DJ Mac as a broadcast appliance without a second admin presence.
- Lobby listing and Bridge link still join the room for a moment while the control socket is up.
- If another browser is in the same room as the same platform user id, disconnecting the console socket can drop that user id from `online_users` until the other client rejoins. That is existing LOGIN identity behavior, not a new presence model.
- Simple mode can turn the room view on when a co-host runs the show from one Mac.

## See also

- [0275](0275-native-broadcast-console-runtime-modes.md)
- [0058](0058-client-session-localstorage.md)
- [0071](0071-admin-platform-identity-for-room-creation.md)
