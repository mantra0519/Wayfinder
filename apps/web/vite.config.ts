import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The browser only ever talks to this origin; Vite forwards /api to the API, so no CORS is needed.
const api = process.env.API_URL ?? "http://localhost:4000";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": api } },
  preview: { port: 4173, proxy: { "/api": api } },
  build: { chunkSizeWarningLimit: 1500 }, // MapLibre alone is about 1 MB before compression
});
