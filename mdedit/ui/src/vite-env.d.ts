/// <reference types="svelte" />
/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" in end-to-end builds (e2e/build.mjs): the page keeps its test hooks. */
  readonly VITE_MDEDIT_E2E?: string;
}
