/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Tauri expects a fixed port in development and a static build in ../ui/dist.
export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
  // The print style sheet is built from these two as raw text (milestone 8): the tests read them too.
  test: { include: ["src/**/*.test.ts"], environment: "node", css: { include: [/github-markdown-light\.css/, /render[\\/]export\.css/] } },
});
