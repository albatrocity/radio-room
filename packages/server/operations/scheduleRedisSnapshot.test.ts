import { describe, expect, it } from "vitest"
import { buildRoomScheduleSnapshotPayload, type ShowRowForSnapshot } from "./scheduleRedisSnapshot"

describe("buildRoomScheduleSnapshotPayload", () => {
  it("orders segments by position and computes durationMinutes", () => {
    const show = {
      id: "show-1",
      title: "Evening",
      startTime: new Date("2026-04-01T20:00:00.000Z"),
      segments: [
        {
          id: "join-2",
          segmentId: "seg-b",
          position: 1,
          durationOverride: null,
          segment: {
            title: "Second",
            duration: 12,
            pluginPreset: null,
          },
        },
        {
          id: "join-1",
          segmentId: "seg-a",
          position: 0,
          durationOverride: 20,
          segment: {
            title: "First",
            duration: 5,
            pluginPreset: { pluginConfigs: { demo: { foo: 1 } } },
            imageUrl: "https://cdn.example/media/segments/v1/abc.jpg",
          },
        },
      ],
    } as unknown as ShowRowForSnapshot

    const snap = buildRoomScheduleSnapshotPayload(show)

    expect(snap.version).toBe(1)
    expect(snap.showId).toBe("show-1")
    expect(snap.showTitle).toBe("Evening")
    expect(snap.startTime).toBe("2026-04-01T20:00:00.000Z")
    expect(snap.segments).toHaveLength(2)
    expect(snap.segments[0].showSegmentId).toBe("join-1")
    expect(snap.segments[0].segmentId).toBe("seg-a")
    expect(snap.segments[0].durationMinutes).toBe(20)
    expect(snap.segments[0].durationOverride).toBe(20)
    expect(snap.segments[0].segment.title).toBe("First")
    expect(snap.segments[0].segment.pluginPreset).toEqual({ pluginConfigs: { demo: { foo: 1 } } })
    expect(snap.segments[0].segment.imageUrl).toBe("https://cdn.example/media/segments/v1/abc.jpg")
    expect(snap.segments[1].segmentId).toBe("seg-b")
    expect(snap.segments[1].segment.imageUrl).toBeNull()
    expect(snap.segments[1].durationMinutes).toBe(12)
    expect(snap.segments[1].durationOverride).toBeNull()
  })

  it("excludes privatePluginContent from the snapshot segment (ADR 0068 secrecy boundary)", () => {
    const show = {
      id: "show-1",
      title: "Quiz night",
      startTime: "2026-04-01T20:00:00.000Z",
      segments: [
        {
          id: "join-1",
          segmentId: "seg-quiz",
          position: 0,
          durationOverride: null,
          segment: {
            title: "Quiz",
            duration: 10,
            pluginPreset: { pluginConfigs: { "quiz-sessions": { enabled: true } } },
            // Server-only: must never reach the (publicly-read) schedule snapshot.
            privatePluginContent: {
              "quiz-sessions": { questions: [{ text: "Q?", acceptedAnswers: ["secret answer"] }] },
            },
          },
        },
      ],
    } as unknown as ShowRowForSnapshot

    const snap = buildRoomScheduleSnapshotPayload(show)

    const segment = snap.segments[0].segment as Record<string, unknown>
    expect(segment).not.toHaveProperty("privatePluginContent")
    expect(Object.keys(segment)).toEqual(["title", "pluginPreset", "imageUrl"])
    expect(JSON.stringify(snap)).not.toContain("secret answer")
  })

  it("excludes tripMapId from the snapshot placement (ADR 0266)", () => {
    const show = {
      id: "show-1",
      title: "Road trip night",
      startTime: "2026-04-01T20:00:00.000Z",
      segments: [
        {
          id: "join-1",
          segmentId: "seg-trip",
          position: 0,
          durationOverride: null,
          tripMapId: "holly-jollys",
          segment: {
            title: "Depart",
            duration: 10,
            pluginPreset: null,
          },
        },
      ],
    } as unknown as ShowRowForSnapshot

    const snap = buildRoomScheduleSnapshotPayload(show)
    const placement = snap.segments[0] as Record<string, unknown>
    expect(placement).not.toHaveProperty("tripMapId")
    expect(JSON.stringify(snap)).not.toContain("holly-jollys")
  })

  it("uses segment duration when override is null", () => {
    const show = {
      id: "s",
      title: "T",
      startTime: "2026-01-01T00:00:00.000Z",
      segments: [
        {
          id: "j",
          segmentId: "x",
          position: 0,
          durationOverride: null,
          segment: { title: "X", duration: 7, pluginPreset: null },
        },
      ],
    } as unknown as ShowRowForSnapshot

    const snap = buildRoomScheduleSnapshotPayload(show)
    expect(snap.segments[0].durationMinutes).toBe(7)
  })
})
