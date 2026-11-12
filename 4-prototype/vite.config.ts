import { defineConfig } from "vite";
export default defineConfig({
  clearScreen: false,
  build: { target: "es2022", outDir: "dist", chunkSizeWarningLimit: 4000, sourcemap: false },
  server: { port: 1420, strictPort: true },
});
