import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

// The FastAPI server (databroom-gui --no-browser) listens on 8765 during development
const API_URL = process.env.DATABROOM_API_URL ?? "http://127.0.0.1:8765";

export default defineConfig({
  plugins: [react()],
  build: {
    // Bundled into the Python package (src/databroom_gui/static)
    outDir: "../src/databroom_gui/static",
    emptyOutDir: true,
  },
  server: {
    proxy: { "/api": API_URL },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    exclude: [...configDefaults.exclude, "e2e/**"], // Playwright's (npm run e2e)
    css: { modules: { classNameStrategy: "non-scoped" } },
  },
});
