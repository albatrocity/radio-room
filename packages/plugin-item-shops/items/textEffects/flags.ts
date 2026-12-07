/**
 * Shared chat-text flag constants (grow / shrink / echo / joker).
 * Kept free of plugin-base imports so item modules can re-export them
 * without hitting ESM circular-export TDZ through `@repo/plugin-base`.
 */
export const GROW_FLAG = "grow"
export const SHRINK_FLAG = "shrink"
export const ECHO_FLAG = "echo"
export const JOKER_FLAG = "joker"
