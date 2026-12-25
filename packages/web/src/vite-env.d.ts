/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GAME_NAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
