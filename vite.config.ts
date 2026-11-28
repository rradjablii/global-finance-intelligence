import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwind()],
  build: { chunkSizeWarningLimit: 1200 },
  worker: { format: "es" },
  test: { testTimeout: 30_000, hookTimeout: 60_000 },
} as any);
