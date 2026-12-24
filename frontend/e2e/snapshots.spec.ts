import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { chooseFile, hideResults, importIt, openModule } from "./steps";
import { number } from "./texts";

const loans = (count: number) =>
  ["loan_id,balance", ...Array.from({ length: count }, (_, index) => `${index + 1},${(index + 1) * 10}`)].join("\n");

/**
 * A step that is frozen gives the same table whatever happens before it, says when it is outdated and takes another one
 * when asked; a source can stay at a step of its dataset, or give a snapshot of the project.
 */
test("a frozen step keeps its table until it is taken again", async ({ page, t, api, server, operation }) => {
  test.setTimeout(120_000);
  const data = join(server.dir, "data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "Prestamos.csv"), loans(30));
  const folder = await newProject(page, api, server, `Congelado ${test.info().project.name}`);
  await importIt(page, t, await chooseFile(page, t, "Prestamos.csv", data), "Prestamos");
  const dataset = (await api("GET", "/project")).manifest.datasets[0];
  await api("POST", `/datasets/${dataset.id}/steps`, { function: "filter_rows", args: [], kwargs: { where: "balance > 50" } });

  // Prestamos (25 rows after its step) -> filter -> "large"
  const made = (await api("POST", "/workflows", { name: "Congelado" })).workflow;
  made.document.definition.nodes = [
    { id: "loans", kind: "source", config: { source: "Prestamos" } },
    { id: "filter", kind: "operation", config: { operation: "filter_rows", kwargs: { where: "balance > 100" } } },
    { id: "large", kind: "output", config: { name: "large" } },
  ];
  made.document.definition.edges = [
    { id: "a", from: { node: "loans", port: "dataset" }, to: { node: "filter", port: "input" } },
    { id: "b", from: { node: "filter", port: "result" }, to: { node: "large", port: "input" } },
  ];
  made.document.execution = { ...made.document.execution, mode: "manual" };
  await api("PUT", `/workflows/${made.id}`, { document: made.document, revision: made.revision });
  await page.reload();
  await openModule(page, t, "pipelineBuilder");

  const filter = await operation("filter_rows");
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const section = panel.getByRole("group", { name: t("pipeline.snapshot"), exact: true });
  const run = page.getByRole("button", { name: t("pipeline.run"), exact: true });
  const saved = page.getByRole("button", { name: t("pipeline.noProblems") });
  const rows = (count: number) => t("pipeline.rowCount", { count, total: number(t, count) });
  const shots = async (name: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
  };
  const pick = async (id: string, title: string) => {
    await page.getByRole("button", { name: t("pipeline.fit") }).click();
    await node(id).click({ position: { x: 20, y: 8 } });
    await expect(panel.getByRole("heading", { name: title, exact: true })).toBeVisible();
  };
  await expect(node("filter")).toBeVisible();
  await hideResults(page, t);

  // frozen at its 20 rows
  await pick("filter", filter);
  await section.getByRole("button", { name: t("pipeline.freeze") }).click();
  await expect(section.getByText(t("pipeline.snapshotCurrent"))).toBeVisible();
  await expect(node("filter")).toContainText(t("pipeline.snapshot_kept"));
  const kept = () => readdirSync(join(folder, "workflows", "snapshots")).filter((file) => file.endsWith(".parquet")).length;
  expect(kept()).toBe(1);
  await section.scrollIntoViewIfNeeded();
  await expectAccessible(page, "a step that gives a snapshot");
  await shots("frozen");

  // the source stays at the file: the step would give something else, and gives the same
  await pick("loans", "Prestamos");
  const state = panel.getByRole("combobox", { name: t("pipeline.sourceState") });
  await expect(state.locator("option")).toHaveCount(3);
  await state.selectOption({ label: t("pipeline.stateAfter", { number: 1, title: filter }) });
  await expect(panel.getByText(t("pipeline.stateAfterHelp"))).toBeVisible();
  await expectAccessible(page, "a source that stays at a step");
  await shots("source-state");
  await expect(saved).toBeVisible();
  await expect(node("filter")).not.toContainText(t("pipeline.snapshot_outdated")); // the same data
  await pick("filter", filter);
  await panel.getByRole("textbox", { name: "where" }).fill("balance > 200");
  await page.keyboard.press("Tab");
  await expect(node("filter")).toContainText(t("pipeline.snapshot_outdated"));
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText(t("pipeline.snapshotWarning_outdated"))).toBeVisible();
  await expectAccessible(page, "an outdated snapshot");
  await shots("outdated");
  await run.click();
  await expect(node("large")).toContainText(rows(20));

  // taken again: 10 rows
  await section.getByRole("button", { name: t("pipeline.freezeAgain") }).click();
  await expect(section.getByText(t("pipeline.snapshotCurrent"))).toBeVisible();
  await expect(saved).toBeVisible();
  await run.click();
  await expect(node("large")).toContainText(rows(10));

  // computed again, and undone
  await section.getByRole("button", { name: t("pipeline.unfreeze") }).click();
  await expect(node("filter")).not.toContainText(t("pipeline.snapshot_kept"));
  await page.getByRole("button", { name: t("pipeline.undo") }).click();
  await expect(node("filter")).toContainText(t("pipeline.snapshot_kept"));
  await expect(saved).toBeVisible();

  // it is there after opening the project again; the files nobody names any more went when it was closed
  await api("POST", "/project/save");
  await api("POST", "/project/close", { discard: false });
  await api("POST", "/projects/open", { path: folder });
  expect(kept()).toBe(1);
  await page.reload();
  await openModule(page, t, "pipelineBuilder");
  await expect(node("filter")).toContainText(t("pipeline.snapshot_kept"));
  await run.click();
  await expect(node("large")).toContainText(rows(10));
});

test("a snapshot of the project is a source of a workflow", async ({ page, t, api, server }) => {
  const data = join(server.dir, "data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "Cuotas.csv"), loans(12));
  writeFileSync(join(data, "Nuevas.csv"), loans(5));
  await newProject(page, api, server, `Origen ${test.info().project.name}`);
  await importIt(page, t, await chooseFile(page, t, "Cuotas.csv", data), "Cuotas");
  await importIt(page, t, await chooseFile(page, t, "Nuevas.csv", data), "Nuevas");
  const [older, newer] = (await api("GET", "/project")).manifest.datasets;
  // a step that uses another table keeps a snapshot of it in the project
  await api("POST", `/datasets/${newer.id}/steps`, { function: "concat", args: [], kwargs: { others: [older.id] } });
  const { snapshots } = (await api("GET", "/project")).manifest;
  expect(snapshots).toHaveLength(1);
  await api("POST", "/workflows", { name: "Origen" });
  await page.reload();
  await openModule(page, t, "pipelineBuilder");

  await page.getByRole("button", { name: t("pipeline.groupSources"), exact: true }).click();
  await page.getByRole("button", { name: t("pipeline.snapshotOf", { name: snapshots[0].name }), exact: true }).click();
  const source = page.locator(".react-flow__node").filter({ hasText: t("pipeline.snapshot_kept") });
  await expect(source).toHaveCount(1);
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();
  const { workflows } = (await api("GET", "/project")).manifest;
  const workflow = await api("GET", `/workflows/${workflows[0].id}`);
  expect(workflow.document.definition.nodes[0]).toMatchObject({ config: { source: "Cuotas" }, snapshot: { rows: 12 } });
  await expectAccessible(page, "a source that gives a snapshot of the project");
});
