import type { ReactElement } from "react"
import { describe, expect, it, vi } from "vitest"
import { ChakraProvider } from "@chakra-ui/react"
import { renderToStaticMarkup } from "react-dom/server"
import { system } from "../theme/chakraTheme"
import type { ChatMessage } from "../types/ChatMessage"
import SystemMessage from "./SystemMessage"

const harness = vi.hoisted(() => ({ peek: false, username: "ada" as string | undefined }))

vi.mock("../hooks/useActors", () => ({
  useCurrentUser: () => (harness.username ? { userId: "ada", username: harness.username } : null),
}))

vi.mock("../hooks/useHasInventoryPeek", () => ({
  useHasInventoryPeek: () => harness.peek,
}))

vi.mock("../lib/navigateToNotificationTarget", () => ({ navigateToTarget: vi.fn() }))

vi.mock("../lib/listenerDisplayName", () => ({
  displayNameForUserId: (userId: string) => userId,
}))

vi.mock("./PresentationThemes/registry", async () => {
  const { createElement } = await import("react")
  return {
    getChatTheme: () => () => createElement("div", { "data-road-sign": "info" }),
  }
})

function render(ui: ReactElement) {
  return renderToStaticMarkup(<ChakraProvider value={system}>{ui}</ChakraProvider>)
}

function prose(meta: ChatMessage["meta"], extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    content: "Somebody pulled off here.",
    timestamp: "2026-10-18T18:00:00.000Z",
    user: { userId: "system" },
    ...extra,
    meta,
  }
}

describe("SystemMessage prose", () => {
  it("highlights a mention and stays a paragraph when a road-trip theme is also set", () => {
    harness.peek = false
    harness.username = "ada"
    const html = render(
      <SystemMessage
        {...prose(
          { type: "prose", status: "warning", theme: "road-trip" },
          { content: "Ada, look at this.", mentions: ["ada"] },
        )}
      />,
    )
    expect(html).toContain('data-mention="true"')
    expect(html).toContain("Ada, look at this.")
    expect(html).not.toContain("data-road-sign")
  })

  it("stacks blank lines in a warning narrative instead of a row of columns", () => {
    harness.peek = false
    const html = render(
      <SystemMessage
        {...prose(
          { type: "prose", status: "warning" },
          {
            content:
              'A bloodhound approaches. "Do you know why I pulled you over?"\n\nHe sniffs the air.\n\nYou wait.',
          },
        )}
      />,
    )
    expect(html).toContain('data-chat-markdown=""')
    expect(html.match(/<p[\s>]/g)).toHaveLength(3)
    expect(html).toContain("flex-direction:column")
    const markdownAt = html.indexOf('data-chat-markdown=""')
    expect(html.indexOf("He sniffs the air.")).toBeGreaterThan(markdownAt)
    expect(html.indexOf("You wait.")).toBeGreaterThan(html.indexOf("He sniffs the air."))
  })

  it("shows the pierce icon and the real name only while X-Ray is on", () => {
    harness.username = "ada"
    harness.peek = true
    const pierced = render(
      <SystemMessage
        {...prose(
          { type: "prose", maskedUserIds: ["user-1"] },
          { content: "Somebody pulled off here." },
        )}
      />,
    )
    expect(pierced).toContain("user-1 pulled off here.")
    expect(pierced).toContain("<svg")
    expect(pierced).not.toContain("Somebody")

    harness.peek = false
    const plain = render(
      <SystemMessage
        {...prose(
          { type: "prose", maskedUserIds: ["user-1"] },
          { content: "Somebody pulled off here." },
        )}
      />,
    )
    expect(plain).toContain("Somebody pulled off here.")
    expect(plain).not.toContain("<svg")
  })
})

describe("SystemMessage dialogue", () => {
  it("renders a named speech bubble with portrait and no site marker", () => {
    harness.peek = false
    harness.username = "ada"
    const html = render(
      <SystemMessage
        {...prose(
          {
            type: "dialogue",
            speaker: {
              name: "Record Clerk",
              icon: "🎧",
              imageUrl: "https://cdn.example/clerk.png",
            },
            theme: "road-trip",
          },
          { content: "Try the jazz crate." },
        )}
      />,
    )
    expect(html).toContain('data-dialogue-message=""')
    expect(html).toContain("Record Clerk")
    expect(html).toContain("Try the jazz crate.")
    expect(html).toContain("https://cdn.example/clerk.png")
    expect(html).not.toContain("data-site-message")
    expect(html).not.toContain("data-road-sign")
  })
})

describe("SystemMessage site", () => {
  it("stays an info-style row with the site icon, even when a road-trip theme is set", () => {
    harness.peek = false
    harness.username = "ada"
    const html = render(
      <SystemMessage
        {...prose(
          { type: "site", icon: "📀", theme: "road-trip" },
          { content: "The bell over the door jangles." },
        )}
      />,
    )
    expect(html).toContain('data-site-message=""')
    expect(html).toContain("📀")
    expect(html).toContain("The bell over the door jangles.")
    expect(html).not.toContain("data-road-sign")
  })

  it("draws a Lucide icon when the site glyph names one", () => {
    harness.peek = false
    const html = render(
      <SystemMessage
        {...prose(
          { type: "site", status: "warning", icon: "Map" },
          { content: "A gravel pull-off." },
        )}
      />,
    )
    expect(html).toContain('data-site-message=""')
    expect(html).toContain("<svg")
    expect(html).not.toContain(">Map<")
  })
})

describe("SystemMessage action", () => {
  it("renders the action button under a themed alert", () => {
    harness.peek = false
    const html = render(
      <SystemMessage
        {...prose(
          {
            type: "alert",
            title: "Sister Anne's",
            action: {
              label: "Open shop",
              target: { surface: "gameState", tabId: "item-shops:item-shops-tab" },
            },
          },
          { content: "Crates are open." },
        )}
      />,
    )
    expect(html).toContain("data-road-sign")
    expect(html).toMatch(/<button[^>]*>Open shop<\/button>/)
  })
})
