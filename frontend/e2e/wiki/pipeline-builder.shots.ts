import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./shots";

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

/** For a graph with many steps in a row, which is seen alone. */
const TALL = { width: 1024, height: 1200 };

/** What each picture does: ``workflow`` opens one of the example, and runs it unless it is told not to; ``whole`` has
 *  the whole graph seen, and what is selected on screen. */
const it = test.extend<{
  workflow: (id: string, options?: { width?: number; height?: number; run?: boolean; results?: boolean }) => Promise<void>;
  whole: (selected?: Locator) => Promise<void>;
  tab: (key: string) => Promise<void>;
}>({
  workflow: async ({ page, t, example }, use) => use(async (id, { width = 1280, height = 940, run = true, results = true } = {}) => {
    await page.setViewportSize({ width, height });
    await example();
    const picker = page.getByRole("combobox", { name: t("pipeline.workflow") });
    await expect(picker).toBeVisible();
    await picker.selectOption(id);
    await expect(page.locator(".react-flow__node-step").first()).toBeVisible();
    if (!results) await page.getByRole("button", { name: t("pipeline.hideResults") }).click();
    if (!run) return;
    await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
    // every one has ended when none waits: what was done, failed or was left out says so
    await expect(page.getByRole("button", { name: t("pipeline.cancelRun") })).toHaveCount(0);
    await expect(page.locator(".react-flow__node-step").filter({ hasText: t("pipeline.kind_output") }).first())
      .not.toContainText(t("pipeline.state_ready"));
  }),
  whole: async ({ page, t }, use) => use(async (selected) => {
    const fit = page.getByRole("button", { name: t("pipeline.fit") });
    await fit.click();
    if (selected) {
      await selected.click();
      await fit.click(); // the panel took some room
    }
    await page.mouse.move(0, 0);
    await page.waitForTimeout(600); // the canvas moves to its place
  }),
  tab: async ({ page, t }, use) => use((key) => page.getByRole("tab", { name: t(key) }).click()),
});

it("the workflow of the quick start, run", async ({ page, workflow, whole, picture }) => {
  await workflow("sales-by-city");
  await whole(node(page, "out"));
  await expect(page.getByRole("row", { name: "Cali 6" })).toBeVisible();
  await picture("quick-start", page.getByRole("main"));
});

it("where the results are saved", async ({ page, t, workflow, picture }) => {
  await workflow("clean-and-combine");
  await page.getByRole("button", { name: t("pipeline.publish") }).click();
  const dialog = page.getByRole("dialog", { name: t("pipeline.publishTitle") });
  await expect(dialog.getByRole("button", { name: t("pipeline.publishAction"), exact: true })).toBeEnabled();
  await picture("save-results", dialog);
});

it("steps that clean, combine and sum", async ({ page, workflow, whole, picture }) => {
  await workflow("clean-and-combine", { ...TALL, results: false });
  await whole();
  await picture("combine", page.locator(".react-flow"));
});

it("three ways of checking", async ({ page, t, workflow, whole, tab, picture }) => {
  await workflow("checks");
  await whole(node(page, "ready"));
  await tab("pipeline.tab_checks");
  await expect(page.getByRole("region", { name: t("rules.results") })).toBeVisible();
  await picture("checks", page.getByRole("main"));
});

it("a limit from three places", async ({ page, workflow, whole, picture }) => {
  await workflow("parameters");
  await whole(node(page, "from_expression"));
  await picture("parameters", page.getByRole("main"));
});

it("an If", async ({ page, workflow, whole, picture }) => {
  await workflow("if", { results: false });
  await whole(node(page, "reached"));
  await picture("if", page.getByRole("main"));
});

it("a Switch and its Select", async ({ page, workflow, whole, picture }) => {
  await workflow("switch", { results: false });
  await whole(node(page, "which"));
  await picture("switch", page.getByRole("main"));
});

it("three loops", async ({ page, workflow, whole, tab, picture }) => {
  await workflow("loops");
  await whole(node(page, "each_city"));
  await tab("pipeline.tab_rounds");
  await picture("loops", page.getByRole("main"));
});

it("the inside of a loop", async ({ page, t, workflow, whole, picture }) => {
  await workflow("loops");
  await node(page, "each_city").click();
  await page.getByRole("button", { name: t("loops.openInside") }).click();
  await expect(node(page, "say")).toBeVisible();
  await page.getByRole("button", { name: t("loops.run") }).click();
  await expect(node(page, "best_out")).toContainText(t("pipeline.rowCount", { count: 1, total: 1 }));
  await whole(node(page, "best_out"));
  await picture("loop-inside", page.getByRole("main"));
});

it("a function that waits for a review", async ({ page, t, workflow, whole, picture }) => {
  await workflow("reuse");
  await whole(node(page, "tax"));
  await expect(page.getByRole("region", { name: t("pipeline.panel") }).getByRole("button", { name: t("own.review") })).toBeVisible();
  await picture("reuse", page.getByRole("main"));
});

it("an alternative that was used", async ({ page, t, workflow, whole, tab, picture }) => {
  await workflow("backup");
  await expect(node(page, "enough")).toContainText(t("pipeline.state_fallback"));
  await whole(node(page, "enough"));
  await tab("pipeline.tab_checks");
  await picture("running", page.getByRole("main"));
});

it("the code of a step", async ({ page, t, workflow, whole, tab, picture }) => {
  await workflow("clean-and-combine", { run: false });
  await whole(node(page, "total"));
  await tab("pipeline.tab_code");
  await page.getByRole("combobox", { name: t("code.language") }).selectOption("pandas");
  await expect(page.locator(".cm-content")).toContainText("aggregate(");
  await picture("code", page.getByRole("main"));
});

it("what goes in a bundle", async ({ page, t, workflow, picture }) => {
  await workflow("closing", { run: false });
  await page.getByRole("button", { name: t("pipeline.export") }).click();
  const dialog = page.getByRole("dialog", { name: t("pipeline.exportTitle") });
  await dialog.getByRole("radio", { name: t("bundles.format_bundle") }).check();
  await expect(dialog.getByText(t("bundles.goes"), { exact: true })).toBeVisible();
  await picture("sharing", dialog);
});

it("the full case", async ({ page, workflow, whole, picture }) => {
  await workflow("closing", { ...TALL, results: false });
  await whole();
  await picture("full-case", page.locator(".react-flow"));
});
