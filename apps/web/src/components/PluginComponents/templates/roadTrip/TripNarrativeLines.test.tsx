import type { ReactElement } from "react"
import { describe, expect, it } from "vitest"
import { ChakraProvider } from "@chakra-ui/react"
import { renderToStaticMarkup } from "react-dom/server"
import { system } from "../../../../theme/chakraTheme"
import { TripNarrativeLines } from "./TripNarrativeLines"

function render(ui: ReactElement) {
  return renderToStaticMarkup(<ChakraProvider value={system}>{ui}</ChakraProvider>)
}

describe("TripNarrativeLines", () => {
  it("puts the portrait and name beside spoken text and leaves narrator lines plain", () => {
    const html = render(
      <TripNarrativeLines
        lines={[
          { text: "The bins are dusty." },
          {
            text: "Try the jazz crate.",
            speaker: {
              name: "Record Clerk",
              icon: "🎧",
              imageUrl: "https://cdn.example/clerk.png",
            },
          },
        ]}
      />,
    )
    expect(html).toContain("The bins are dusty.")
    expect(html).toContain('data-trip-speech=""')
    expect(html).toContain("Record Clerk")
    expect(html).toContain("Try the jazz crate.")
    expect(html).toContain("https://cdn.example/clerk.png")
    expect(html).not.toContain("Record Clerk:")
  })

  it("falls back to the character icon when there is no portrait image", () => {
    const html = render(
      <TripNarrativeLines lines={[{ text: "Wave.", speaker: { name: "Bo", icon: "👋" } }]} />,
    )
    expect(html).toContain("👋")
    expect(html).toContain("Wave.")
    expect(html).not.toContain("<img")
  })
})
