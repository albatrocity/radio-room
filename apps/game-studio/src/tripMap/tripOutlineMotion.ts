/** Full route-track row height (px). */
export const TRACK_ROW_HEIGHT = 84
export const TRACK_LINE_Y = 34

/** True when an outline ancestor is the (retired) condensed sticky strip. */
export function isOutlineCondensed(el: Element | null): boolean {
  return Boolean(el?.closest('[data-condensed="true"]'))
}
