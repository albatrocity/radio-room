import { Box, HStack, Icon, Image, Stack, Text } from "@chakra-ui/react"
import type { TripStoreNarrativeLine } from "@repo/road-trip-map"
import ParsedEmojiMessage from "../../../ParsedEmojiMessage"
import { getIcon } from "../../icons"

/**
 * Trip-tab recap lines (ADR 0256). Spoken lines use the same portrait bubble as
 * chat dialogue: image, else a Lucide icon, else the emoji.
 */
export function TripNarrativeLines({ lines }: { lines: TripStoreNarrativeLine[] }) {
  return (
    <Stack gap={2} px={3} pb={1}>
      {lines.map((line, index) =>
        line.speaker ? (
          <HStack key={index} align="flex-start" gap={3} data-trip-speech="">
            <SpeakerPortrait speaker={line.speaker} />
            <Stack gap={1} flex="1" minW={0}>
              <Text fontSize="xs" fontWeight="semibold">
                {line.speaker.name}
              </Text>
              <Box bg="secondaryBg" borderRadius="lg" px={3} py={2} fontSize="sm" maxW="full">
                <ParsedEmojiMessage content={line.text} />
              </Box>
            </Stack>
          </HStack>
        ) : (
          <Text key={index} fontSize="sm" whiteSpace="pre-wrap">
            {line.text}
          </Text>
        ),
      )}
    </Stack>
  )
}

function SpeakerPortrait({ speaker }: { speaker: NonNullable<TripStoreNarrativeLine["speaker"]> }) {
  const LucideIcon = speaker.icon ? getIcon(speaker.icon) : undefined
  return (
    <Box
      boxSize="36px"
      borderRadius="full"
      overflow="hidden"
      flexShrink={0}
      bg="secondaryBg"
      display="flex"
      alignItems="center"
      justifyContent="center"
      aria-hidden
    >
      {speaker.imageUrl ? (
        <Image src={speaker.imageUrl} alt="" boxSize="36px" objectFit="cover" />
      ) : LucideIcon ? (
        <Icon as={LucideIcon} boxSize={5} />
      ) : speaker.icon ? (
        <Text as="span" fontSize="lg" lineHeight={1}>
          {speaker.icon}
        </Text>
      ) : null}
    </Box>
  )
}
