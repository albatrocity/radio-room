/** Full route-track row height (px). The sticky strip scales the stack to fit. */
export const TRACK_ROW_HEIGHT = 84
export const TRACK_LINE_Y = 34

/** Fixed height of the sticky scrub strip (route lines + viewport band). */
export const OUTLINE_STRIP_HEIGHT_PX = 80

export function isOutlineCondensed(el: Element | null): boolean {
  return Boolean(el?.closest('[data-condensed="true"]'))
}
