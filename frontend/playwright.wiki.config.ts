import { defineConfig } from "@playwright/test";

import journeys from "./playwright.config";

/**
 * The pictures of the guides (npm run wiki:shots, or npm run wiki:shots -- <module id>): e2e/wiki/*.shots.ts, outside
 * npm run e2e. They are taken in each language and theme, like the journeys, and at twice the size.
 */
export default defineConfig({
  ...journeys,
  testDir: "e2e/wiki",
  testMatch: "*.shots.ts",
  use: { ...journeys.use, deviceScaleFactor: 2 },
});
