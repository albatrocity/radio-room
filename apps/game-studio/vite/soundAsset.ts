/**
 * Local re-export for Vite middleware. Prefer `@repo/map-site-assets` from app
 * and server code; this file stays for any remaining vite-local imports.
 */
export {
  MAX_SOUND_BYTES,
  checkSound,
  type SoundFormat,
  type SoundCheckResult,
} from "../../../packages/map-site-assets/src/soundAsset.ts"
