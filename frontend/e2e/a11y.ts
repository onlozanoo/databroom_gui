import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** WCAG 2.1, levels A and AA (DESIGN_GUIDE section 9). */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/**
 * What the page shows passes axe's WCAG 2.1 A and AA rules (in the test's theme and language), and nothing is wider
 * than the window, 1280 px in the journeys. ``screen`` names it in the failure.
 */
export async function expectAccessible(page: Page, screen: string): Promise<void> {
  // a dialog fading in is not yet the contrast the user reads
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const found = violations.map(
    (violation) =>
      `${violation.id} (${violation.impact}): ${violation.help} — ` +
      violation.nodes
        .slice(0, 3)
        .map((node) => `${node.target.join(" ")} ${node.failureSummary?.split("\n").slice(1, 2).join("") ?? ""}`.trim())
        .join(" | "),
  );
  expect(found, `axe on ${screen}`).toEqual([]);
  const width = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, window: window.innerWidth }));
  expect(width.page, `${screen} is wider than the window`).toBeLessThanOrEqual(width.window);
}
