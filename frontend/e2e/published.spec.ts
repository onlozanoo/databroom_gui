import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { chooseFile, expectRows, hideResults, importIt, openModule, undo, workspace } from "./steps";
import { number, pattern } from "./texts";

const LOANS = ["loan_id,balance", ...Array.from({ length: 30 }, (_, index) => `${index + 1},${(index + 1) * 10}`)].join("\n");

/**
 * Results of a workflow become datasets of the project. The linked one says when the workflow would give other data and
 * takes it when asked, with its own steps on it; the independent one stays as it is. None can be made from itself.
 */
test("a dataset linked to a workflow says when it is outdated and is updated when asked", async ({ page, t, api, server, operation }) => {
  test.setTimeout(150_000);
  const data = join(server.dir, "data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "Prestamos.csv"), LOANS);
  const folder = await newProject(page, api, server, `Vinculado ${test.info().project.name}`);
  await importIt(page, t, await chooseFile(page, t, "Prestamos.csv", data), "Prestamos");
  const [origin] = (await api("GET", "/project")).manifest.datasets;

  // Prestamos -> filter (20 rows) -> "large"
  const made = (await api("POST", "/workflows", { name: "Mensual" })).workflow;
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
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const shots = async (name: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
  };
  const said = (state: string) => t("links.summary", { state: t(`links.short_${state}`) });
  const listed = (name: string, state?: string) =>
    workspace(page, t).getByRole("button", { name: state ? `${name} (${said(state)})` : name, exact: true });
  const files = () => readdirSync(join(folder, "datasets", "published")).filter((file) => file.endsWith(".parquet")).length;

  // the result, linked, and the step before it as it is now
  await expect(node("filter")).toBeVisible();
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await expect(node("large")).toContainText(t("pipeline.rowCount", { count: 20, total: number(t, 20) }));
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await node("filter").click({ position: { x: 20, y: 8 } });
  await expect(panel.getByRole("heading", { name: filter, exact: true })).toBeVisible();
  await results.getByRole("button", { name: t("pipeline.publish") }).click();
  const dialog = page.getByRole("dialog", { name: t("pipeline.publishTitle") });
  await dialog.getByRole("radio", { name: t("pipeline.publishTo_datasets") }).check();
  await dialog.getByRole("textbox", { name: t("pipeline.datasetNameOf", { name: "large" }) }).fill("Grandes");
  await dialog.getByRole("checkbox", { name: t("pipeline.selectedStep", { name: filter }) }).check();
  await dialog.getByRole("textbox", { name: t("pipeline.datasetNameOf", { name: filter }) }).fill("Copia");
  await dialog.getByRole("combobox", { name: t("pipeline.linkOf", { name: filter }) }).selectOption("independent");
  await expectAccessible(page, "results saved as datasets");
  await shots("publish-datasets");
  await dialog.getByRole("button", { name: t("pipeline.makeDatasets") }).click();
  await expect(dialog.getByText(t("pipeline.datasetsMade", { count: 2 }))).toBeVisible();
  await expect(dialog.getByText(`Copia · ${t("pipeline.independent")}`)).toBeVisible();
  await expectAccessible(page, "the datasets made");
  await shots("datasets-made");
  await dialog.getByRole("button", { name: t("pipeline.openNamed", { name: "Grandes" }) }).click();

  // it is one more dataset, with its own steps
  await expect(listed("Grandes", "current")).toHaveAttribute("aria-current", "true");
  await expect(listed("Copia")).toBeVisible();
  await expectRows(page, t, 20);
  const { datasets } = (await api("GET", "/project")).manifest;
  const linked = datasets.find((item: { name: string }) => item.name === "Grandes");
  await api("POST", `/datasets/${linked.id}/steps`, { function: "filter_rows", args: [], kwargs: { where: "balance <= 280" } });
  await api("POST", `/datasets/${origin.id}/steps`, { function: "filter_rows", args: [], kwargs: { where: "balance > 200" } });
  await page.reload();
  await expect(listed("Grandes", "outdated")).toBeVisible();
  await expectRows(page, t, 18); // nothing changes by itself
  const notice = page.getByRole("region", { name: t("links.notice") });
  const openLink = async (state: string) => {
    await page.getByRole("button", { name: said(state), exact: true }).click();
    await expect(notice).toBeVisible();
  };
  await openLink("outdated");
  await expect(notice.getByText(pattern(t, "links.originNamed", ["date"], { name: "large", workflow: "Mensual" }))).toBeVisible();
  await expectAccessible(page, "a dataset that is outdated");
  await shots("outdated");
  await notice.getByRole("button", { name: t("links.update") }).click();
  await expect(listed("Grandes", "current")).toBeVisible();
  await expectRows(page, t, 8); // 210..300, and its own step
  await page.keyboard.press("Escape");
  await undo(page, t);
  await expect(listed("Grandes", "outdated")).toBeVisible();
  await expectRows(page, t, 18);
  await workspace(page, t).getByRole("button", { name: t("links.updateNamed", { name: "Grandes" }) }).click();
  await expect(listed("Grandes", "current")).toBeVisible();
  await expectRows(page, t, 8);

  // from there to the node that makes it, which cannot be made from it
  await openLink("current");
  await notice.getByRole("button", { name: t("links.openWorkflow") }).click();
  await expect(panel.getByRole("heading", { name: "large", exact: true })).toBeVisible();
  await hideResults(page, t);
  const own = panel.getByRole("group", { name: t("links.ofNode") });
  await expect(own.getByText(t("links.state_current"))).toBeVisible();
  await expectAccessible(page, "a node with a linked dataset");
  await shots("node-datasets");
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await node("loans").click({ position: { x: 20, y: 8 } });
  await panel.getByRole("combobox", { name: t("pipeline.dataset") }).selectOption("Grandes");
  await page.getByRole("button", { name: t("pipeline.problems", { count: 1 }) }).click();
  await expect(page.getByText(t("errors.project_cycle", { dataset: "Grandes", source: "Grandes" }))).toBeVisible();
  await expect(panel.getByText(t("links.state_cycle"))).toBeVisible();
  await expectAccessible(page, "a dataset made from itself");
  await shots("cycle");
  await page.getByRole("button", { name: t("pipeline.undo") }).click();
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();

  // after opening the project again it is there with its state, and only the file in use
  await api("POST", "/project/save");
  await api("POST", "/project/close", { discard: false });
  await api("POST", "/projects/open", { path: folder });
  expect(files()).toBe(1);
  await page.reload();
  await openModule(page, t, "dataCleaning");
  await listed("Grandes", "current").click();
  await expectRows(page, t, 8);

  // unlinked it is one like the others, and its data goes with it
  await openLink("current");
  await notice.getByRole("button", { name: t("links.unlink") }).click();
  await expect(listed("Grandes")).toBeVisible();
  await expectRows(page, t, 8);
  await workspace(page, t).getByRole("button", { name: t("datasets.removeNamed", { name: "Grandes" }) }).click();
  await expect(page.getByText(t("datasets.removeManagedBody", { name: "Grandes" }))).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: t("datasets.remove") }).click();
  await expect(listed("Grandes")).toHaveCount(0);
  await api("POST", "/project/save");
  await api("POST", "/project/close", { discard: false });
  expect(files()).toBe(1); // the version saved before has it
  await api("POST", "/projects/open", { path: folder });
  await api("POST", "/project/save");
  await api("POST", "/project/close", { discard: false });
  expect(files()).toBe(0);
});
