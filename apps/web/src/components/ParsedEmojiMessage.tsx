import { Em, Image, Link, Stack, Strong, Text } from "@chakra-ui/react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkBreaks from "remark-breaks"
import remarkGemoji from "remark-gemoji"

function buildMarkdownTheme(inlineParagraphs: boolean) {
  const inlineDisplay = inlineParagraphs ? "inline" : undefined
  return {
    p: ({ children }) => {
      return (
        <Text as={inlineParagraphs ? "span" : "p"} display={inlineDisplay} m={0}>
          {children}
        </Text>
      )
    },
    em: ({ children }) => {
      return <Em display={inlineDisplay}>{children}</Em>
    },
    strong: ({ children }) => {
      return <Strong display={inlineDisplay}>{children}</Strong>
    },
    a: ({ children, href }) => {
      return (
        <Link
          rel="noopener noreferrer"
          textDecoration="underline"
          target="_blank"
          href={href}
          display={inlineDisplay}
        >
          {children}
        </Link>
      )
    },
    img: ({ src, alt }) => {
      return (
        <Image src={src} alt={alt || "Image"} maxW="100%" maxH="60vh" w="100%" objectFit="contain" />
      )
    },
  }
}

const markdownTheme = buildMarkdownTheme(false)

const ParsedEmojiMessage = ({
  content,
  inlineParagraphs = false,
}: {
  content: string
  inlineParagraphs?: boolean
}) => {
  const markdown = (
    <ReactMarkdown
      remarkPlugins={[remarkGemoji, remarkBreaks, remarkGfm]}
      components={inlineParagraphs ? buildMarkdownTheme(true) : markdownTheme}
      skipHtml
    >
      {content}
    </ReactMarkdown>
  )
  // ReactMarkdown returns a fragment. A flex row (alert, site, chat body) would
  // lay each paragraph out as its own column, so block markdown stacks here.
  if (inlineParagraphs) return markdown
  return (
    <Stack minW={0} flex="1" w="full" data-chat-markdown="">
      {markdown}
    </Stack>
  )
}

export default ParsedEmojiMessage
