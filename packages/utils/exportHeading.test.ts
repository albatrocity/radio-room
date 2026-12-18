import { describe, expect, it } from "vitest"
import { exportH2, exportHeadingSlug } from "./exportHeading"

describe("exportH2", () => {
  it("anchors a section heading", () => {
    expect(exportHeadingSlug("Road Trip Timeline")).toBe("road-trip-timeline")
    expect(exportHeadingSlug("Queue (Upcoming)")).toBe("queue-upcoming")
    expect(exportH2("Polls")).toBe('<h2 id="polls"><a href="#polls">Polls</a></h2>')
    expect(exportH2("A & B")).toBe('<h2 id="a-and-b"><a href="#a-and-b">A &amp; B</a></h2>')
  })
})
