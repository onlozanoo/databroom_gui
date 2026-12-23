import type { Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { importFile, openModule } from "./steps";
import { number } from "./texts";

interface Workflow {
  id: string;
  revision: string;
  document: { definition: { nodes: unknown[]; edges: unknown[] }; presentation: Record<string, unknown> };
}

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const pick = (page: Page, id: string) => node(page, id).click({ position: { x: 24, y: 14 } });

test("previews while editing, a complete run and what gets old", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Ejecutar ${test.info().project.name}`);
  await importFile(page, t, "ventas.csv");
  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Ejecutar" });
  Object.assign(workflow.document.definition, {
    nodes: [
      { id: "s", kind: "source", config: { source: "ventas" } },
      { id: "u", kind: "operation", config: { operation: "drop_duplicates", kwargs: {} } },
      { id: "f", kind: "operation", config: { operation: "filter_rows", kwargs: { where: "monto > 100" } } },
      { id: "o", kind: "output", config: { name: "result" } },
      { id: "all", kind: "output", config: { name: "everything" } },
    ],
    edges: [["s", "u"], ["u", "f"], ["f", "o"], ["s", "all"]].map(([from, to]) => ({
      id: `${from}-${to}`, from: { node: from, port: from === "s" ? "dataset" : "result" }, to: { node: to, port: "input" },
    })),
  });
  workflow.document.presentation = {
    positions: { s: { x: 0, y: 0 }, u: { x: 0, y: 120 }, f: { x: 0, y: 240 }, o: { x: 0, y: 440 }, all: { x: 280, y: 120 } },
  };
  await api("PUT", `/workflows/${workflow.id}`, { document: workflow.document, revision: workflow.revision });
  await openModule(page, t, "pipelineBuilder");
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const rows = (count: number) => t("pipeline.rowCount", { count, total: number(t, count) });
  const state = (name: string) => t(`pipeline.state_${name}`);
  await expect(node(page, "o")).toContainText(state("ready"));

  // selecting a node is enough to see its first rows; the sample is smaller than the file only when asked
  await pick(page, "f");
  await expect(results.getByText(t("pipeline.badge_allRows"))).toBeVisible();
  await expect(results.getByRole("cell", { name: "Marta" })).toBeVisible();
  await expect(node(page, "f")).toContainText(rows(6));
  await expect(node(page, "o")).toContainText(state("ready")); // nothing else ran
  await expectAccessible(page, "the preview of a node");

  // the complete run
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await expect(node(page, "o")).toContainText(rows(6));
  await expect(results.getByTitle(t("pipeline.badgeHelp_complete"))).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-results.png` });
  for (const tab of ["schema", "profile", "logs"]) {
    await results.getByRole("tab", { name: t(`pipeline.tab_${tab}`) }).click();
    await expect(results.getByRole("table")).toBeVisible();
    await expectAccessible(page, `the results: ${tab}`);
  }
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-logs.png` });
  await results.getByRole("tab", { name: t("pipeline.tab_preview") }).click();

  // a change makes old what depends on it, and only that; the node being edited is previewed again
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  await panel.getByRole("textbox", { name: "where" }).fill("monto > 200");
  await page.keyboard.press("Tab");
  await expect(node(page, "o")).toContainText(state("stale"));
  await expect(node(page, "all")).toContainText(state("success"));
  await expect(node(page, "f")).toContainText(rows(3));
  await expect(results.getByRole("cell", { name: "Marta" })).toBeVisible();

  // reactive: the complete result follows each change by itself
  await page.getByRole("button", { name: t("pipeline.runOptions") }).click();
  await expectAccessible(page, "the menu of what to run");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-run.png` });
  await page.getByRole("menuitemradio", { name: t("pipeline.mode_reactive") }).click();
  await expect(node(page, "o")).toContainText(rows(3));

  // the panel follows the keyboard and closes
  const edge = results.getByRole("separator", { name: t("pipeline.resizeResults") });
  const before = (await results.boundingBox())!.height;
  await edge.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await results.boundingBox())!.height).toBeGreaterThan(before);
  await results.getByRole("button", { name: t("pipeline.hideResults") }).click();
  await expect(results.getByRole("tabpanel")).toHaveCount(0);
});

test("a step that fails says why, and what follows does not run", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Fallo ${test.info().project.name}`);
  await importFile(page, t, "ventas.csv");
  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Fallo" });
  Object.assign(workflow.document.definition, {
    nodes: [
      { id: "s", kind: "source", config: { source: "ventas" } },
      { id: "f", kind: "operation", config: { operation: "drop_columns", kwargs: { columns: ["no_existe"] } } },
      { id: "o", kind: "output", config: { name: "result" } },
    ],
    edges: [["s", "f"], ["f", "o"]].map(([from, to]) => ({
      id: `${from}-${to}`, from: { node: from, port: from === "s" ? "dataset" : "result" }, to: { node: to, port: "input" },
    })),
  });
  workflow.document.presentation = { positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 120 }, o: { x: 0, y: 280 } } };
  await api("PUT", `/workflows/${workflow.id}`, { document: workflow.document, revision: workflow.revision });
  await openModule(page, t, "pipelineBuilder");
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await expect(node(page, "f")).toContainText(t("pipeline.state_failed"));
  await expect(node(page, "o")).toContainText(t("pipeline.state_blocked"));
  await pick(page, "f");
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  await expect(results.getByRole("alert")).toContainText("no_existe");
  await expect(results.getByRole("button", { name: t("pipeline.publish") })).toBeDisabled();
  await expectAccessible(page, "a step that failed");
  await pick(page, "o");
  await expect(results.getByRole("alert")).toContainText(t("pipeline.why_blocked"));
});
