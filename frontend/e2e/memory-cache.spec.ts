import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { chooseFile, hideResults, importIt, openModule } from "./steps";
import { number, pattern } from "./texts";

const LOANS = ["loan_id,balance", ...Array.from({ length: 30 }, (_, index) => `${index + 1},${(index + 1) * 10}`)].join("\n");

/**
 * With no memory for them, the results that are not outputs go and are computed again when they are looked at; one kept
 * on disk is there also after closing the project, until the cache is emptied.
 */
test("a result that is not kept is computed again, and one on disk is there after reopening", async ({ page, t, api, server, operation }) => {
  test.setTimeout(120_000);
  const data = join(server.dir, "data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "Loans.csv"), LOANS);
  const folder = await newProject(page, api, server, `Memoria ${test.info().project.name}`);
  await importIt(page, t, await chooseFile(page, t, "Loans.csv", data), "Loans");

  // Loans -> filter -> sort -> "large", which is the same table as the one sorted
  const made = (await api("POST", "/workflows", { name: "Memoria" })).workflow;
  made.document.definition.nodes = [
    { id: "loans", kind: "source", config: { source: "Loans" } },
    { id: "filter", kind: "operation", config: { operation: "filter_rows", kwargs: { where: "balance > 100" } } },
    { id: "sort", kind: "operation", config: { operation: "sort_rows", kwargs: { by: ["balance"] } } },
    { id: "large", kind: "output", config: { name: "large" } },
  ];
  made.document.definition.edges = [
    { id: "a", from: { node: "loans", port: "dataset" }, to: { node: "filter", port: "input" } },
    { id: "b", from: { node: "filter", port: "result" }, to: { node: "sort", port: "input" } },
    { id: "c", from: { node: "sort", port: "result" }, to: { node: "large", port: "input" } },
  ];
  made.document.execution = { ...made.document.execution, mode: "manual" };
  await api("PUT", `/workflows/${made.id}`, { document: made.document, revision: made.revision });
  await page.reload();
  await openModule(page, t, "pipelineBuilder");

  const filter = await operation("filter_rows");
  const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const run = page.getByRole("button", { name: t("pipeline.run"), exact: true });
  const rows = (count: number) => t("pipeline.rowCount", { count, total: number(t, count) });
  const tab = (name: string) => results.getByRole("tab", { name: t(`pipeline.tab_${name}`) });
  const shots = async (name: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
  };
  const written = () => {
    const cache = join(folder, ".databroom", "cache", "workflows");
    return existsSync(cache) ? readdirSync(cache).filter((file) => file.endsWith(".parquet")).length : 0;
  };
  const pick = async (id: string, title: string) => {
    await page.getByRole("button", { name: t("pipeline.fit") }).click();
    await node(id).click({ position: { x: 20, y: 8 } });
    await expect(panel.getByRole("heading", { name: title, exact: true })).toBeVisible();
  };
  await expect(node("filter")).toBeVisible();
  await hideResults(page, t);

  // no memory for this workflow
  await page.getByRole("button", { name: t("pipeline.runOptions") }).click();
  await page.getByRole("menuitem", { name: t("pipeline.resourcesItem") }).click();
  const limits = page.getByRole("dialog", { name: t("pipeline.resourcesTitle") });
  const memory = limits.getByRole("spinbutton", { name: t("resources.memory_mb") });
  await expect(memory).toHaveAttribute("placeholder", t("pipeline.generalLimit", { value: 512 }));
  await memory.fill("0");
  await page.keyboard.press("Tab");
  await expectAccessible(page, "what a workflow may use");
  await shots("limits");
  await limits.getByRole("button", { name: t("common.close"), exact: true }).last().click();
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();

  // its rows went when the output had them
  await run.click();
  await expect(node("large")).toContainText(rows(20));
  await pick("filter", filter);
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  await expect(results.getByText(t("pipeline.notKept", { count: 20, total: number(t, 20) }))).toBeVisible();
  await expectAccessible(page, "a result that is not kept");
  await shots("not-kept");
  await results.getByRole("button", { name: t("pipeline.computeAgain") }).click();
  await expect(results.getByRole("cell", { name: "110", exact: true })).toBeVisible();
  await expect(results.getByRole("button", { name: t("pipeline.publish") })).toBeEnabled();
  expect(written()).toBe(0); // it takes nothing to compute

  // on disk because it says so
  const kept = panel.getByRole("combobox", { name: t("pipeline.cache"), exact: true });
  await kept.selectOption("disk");
  await expect(panel.getByText(t("pipeline.cacheHelp_disk"))).toBeVisible();
  await kept.scrollIntoViewIfNeeded();
  await shots("node-cache");
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();
  await run.click();
  await expect.poll(written).toBe(1);
  await expect(results.getByRole("cell", { name: "110", exact: true })).toBeVisible();

  // another opening of the project has it
  await api("POST", "/project/save");
  await api("POST", "/project/close", { discard: false });
  await api("POST", "/projects/open", { path: folder });
  await page.reload();
  await openModule(page, t, "pipelineBuilder");
  await expect(node("filter")).toBeVisible();
  await run.click();
  await expect(node("large")).toContainText(rows(20));
  await tab("logs").click();
  await expect(results.getByText(t("pipeline.fromCache_disk")).first()).toBeVisible();
  await expectAccessible(page, "what each node did, with results from the disk");
  await shots("from-disk");

  // the general limits, and what the project keeps
  await page.goto("/settings");
  const section = page.getByRole("group", { name: t("resources.title") });
  await expect(section.getByText(pattern(t, "resources.usage", ["memory", "disk"], { count: 1 }))).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await expectAccessible(page, "the memory and the cache in Settings");
  await shots("settings");
  await section.getByRole("button", { name: t("resources.empty") }).click();
  await expect(section.getByText(pattern(t, "resources.usage", ["memory", "disk"], { count: 0 }))).toBeVisible();
  expect(written()).toBe(0);
  const parallel = section.getByRole("spinbutton", { name: t("resources.parallel") });
  await parallel.fill("1");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await api("GET", "/settings/resources")).parallel).toBe(1);
  await parallel.fill("2");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await api("GET", "/settings/resources")).parallel).toBe(2);
});
