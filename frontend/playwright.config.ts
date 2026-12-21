import { defineConfig, devices } from "@playwright/test";

/** Every journey runs in both languages and both themes (the browser's language and color scheme choose them). */
const LANGUAGES = [
  ["en", "en-US"],
  ["es", "es-ES"],
] as const;
const THEMES = ["light", "dark"] as const;

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.results",
  globalSetup: "./e2e/global-setup.ts",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  // each worker starts its own GUI server
  workers: Number(process.env.DATABROOM_E2E_WORKERS ?? (process.env.CI ? 2 : 3)),
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "e2e/.report" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 800 },
    actionTimeout: 15_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: LANGUAGES.flatMap(([language, locale]) =>
    THEMES.map((colorScheme) => ({ name: `${language}-${colorScheme}`, use: { locale, colorScheme } })),
  ),
});
