# 0286. Built-in soundboard in Simple mode

**Date:** 2026-12-23
**Status:** Partially superseded by [0288](0288-mac-app-without-advanced-mode.md) (the app has no Farrago page)

## Context

Soundboard tiles come from Farrago, driven over OSC ([0030](0030-local-remote-farrago-soundboard.md)). A co-host in Simple mode ([0281](0281-simple-mode-audio-engine-process.md)) would have to buy and set up Farrago, and the engine would not mix it. Tiles are fired by hand, not by segments ([0279](0279-remove-segment-farrago-cues.md)).

## Decision

1. **The engine plays tiles and keeps the list.** Tiles use the clip decoder and playback from [0282](0282-clips-through-the-audio-engine.md). The list is `Soundboard/board.json`, beside the engine's settings.
2. **The app copies files into that folder**, because macOS gives file access to the app the file was dropped on. Moving the original does not break a tile. A removed tile's copy goes to the Trash.
3. **Tiles up to 30 seconds stay in memory**, with a limit of 12 minutes for the whole board. Others are decoded when pressed.
4. **Two sources reach the mixer:** tiles that duck the music and tiles that do not. The mixer needs no strip per tile. One strip sets the level of the whole board.
5. **The engine decides whether a press starts or stops a tile.** The app's view of what is playing can be a moment old.
6. **Each tile has a square, on a grid six wide**, and squares can be empty. The width does not follow the window, so tiles stay where a co-host learned to find them. A set is a page with a grid of its own, as in Farrago. The app and each remote device choose which set they show, so nobody changes another's page. The engine stores the sets and squares. The app works out which tiles make room for one being dragged, and sends every move in one request.
7. **Each mode has its own Soundboard page.** Advanced mode keeps Farrago's. The page at `:9876/soundboard` stays Farrago-only. Simple mode has its own page for other devices ([0287](0287-soundboard-remote-on-the-network.md)).

## Consequences

- Farrago is not needed in Simple mode. Its sets are not imported.
- A press is heard in about 3 ms, or 140 ms for a tile that is not in memory, plus the headphone delay.
- In a narrow pane, such as beside the room, tiles shrink so that all six columns still fit.
- Up to 16 tiles play at once, and a tile plays for 10 minutes at most.
- A board holds 500 tiles in all its sets together. Tiles have no keys of their own.
- A set can only be deleted once it is empty. The app moves its files to the Trash first.
- **Mix into air** and **In monitor** apply to the whole board, through the API only.

This amends [0030](0030-local-remote-farrago-soundboard.md) for Simple mode.

## See also

- [0287](0287-soundboard-remote-on-the-network.md)
- [0282](0282-clips-through-the-audio-engine.md)
- `.cursor/plans/simple_mode_audio_engine.plan.md`
