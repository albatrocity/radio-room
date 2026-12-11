/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STUDIO_MODE?: string
  readonly VITE_API_URL?: string
  readonly VITE_ASSET_CDN_BASE_URL?: string
  readonly VITE_AUTH_COOKIE_DOMAIN?: string
  readonly VITE_STUDIO_BRIDGE_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module "*.wasm?url" {
  const src: string
  export default src
}
