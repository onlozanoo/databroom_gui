import { defineConfig, devices } from "@playwright/test";

/**
 * Measurements with a million rows (npm run perf): e2e/*.perf.ts, outside npm run e2e. One worker, so nothing
 * competes with what is measured; English and the light theme only.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.perf.ts",
  outputDir: "e2e/.results",
  globalSetup: "./e2e/perf-setup.ts",
  timeout: 15 * 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 800 },
    locale: "en-US",
    colorScheme: "light",
    actionTimeout: 15_000,
    trace: "retain-on-failure",
  },
});
