import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

import { pxToRemPlugin } from "./pxToRem.ts";
import { thirdPartyNoticesPlugin } from "./thirdPartyNotices.ts";

// The FastAPI server (databroom-gui --no-browser) listens on 8765 during development
const API_URL = process.env.DATABROOM_API_URL ?? "http://127.0.0.1:8765";

export default defineConfig({
  plugins: [react(), thirdPartyNoticesPlugin()],
  // the size of the interface is the root font size (src/theme/scale.ts)
  css: { postcss: { plugins: [pxToRemPlugin] } },
  build: {
    // Bundled into the Python package (src/databroom_gui/static)
    outDir: "../src/databroom_gui/static",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // The libraries of the first screen in two chunks of their own, so none passes 500 kB. CodeMirror stays out
        // of them: it loads with the first code editor (ui/CodeEditor.tsx), and the Code module when it is opened.
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/ },
            {
              name: "libs",
              test: /node_modules[\\/](@radix-ui|@floating-ui|@tanstack|@dnd-kit|i18next|react-i18next|lucide-react|zustand|use-sync-external-store|aria-hidden|react-remove-scroll[^\\/]*|react-style-singleton|use-callback-ref|use-sidecar|get-nonce|tslib|html-parse-stringify|void-elements)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    // the guides are in docs/wiki, outside this folder
    fs: { allow: [".."] },
    proxy: { "/api": API_URL },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    exclude: [...configDefaults.exclude, "e2e/**"], // Playwright's (npm run e2e)
    css: { modules: { classNameStrategy: "non-scoped" } },
  },
});
