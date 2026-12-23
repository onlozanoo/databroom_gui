import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { chooseFile, hideResults, importIt, openModule } from "./steps";
import { number, pattern } from "./texts";

const LOANS = "loan_id,balance\n1,100\n2,200\n3,300\n";
const BACKUP = "loan_id,balance\n9,900\n";

/**
 * A step that fails with the real engine: it stops everything, then only its branch, then it is replaced by another node.
 * And a file that is not there when it is read and comes back while the node waits to try again.
 */
test("a failure stops everything, only its branch, or uses another node; a missing file is tried again", async ({ page, t, api, server, operation }) => {
  test.setTimeout(120_000);
  const name = `Fallos ${test.info().project.name}`;
  const [data, out] = [join(server.dir, "data"), join(server.dir, "out")];
  for (const path of [data, out]) mkdirSync(path, { recursive: true });
  writeFileSync(join(data, "Loans.csv"), LOANS);
  writeFileSync(join(data, "Backup.csv"), BACKUP);
  const folder = await newProject(page, api, server, name);
  for (const file of ["Loans", "Backup"]) await importIt(page, t, await chooseFile(page, t, `${file}.csv`, data), file);

  // Loans -> a filter that compares numbers with text -> "strict", and Loans -> "all"
  const made = (await api("POST", "/workflows", { name: "Fallos" })).workflow;
  const wire = (from: string, to: string, source = "dataset") =>
    ({ id: `${from}-${to}`, from: { node: from, port: source }, to: { node: to, port: "input" } });
  made.document.definition.nodes = [
    { id: "loans", kind: "source", config: { source: "Loans" } }, { id: "backup", kind: "source", config: { source: "Backup" } },
    { id: "filter", kind: "operation", config: { operation: "filter_rows", kwargs: { where: "balance > 'x'" } } },
    { id: "strict", kind: "output", config: { name: "strict" } }, { id: "all", kind: "output", config: { name: "all" } },
  ];
  made.document.definition.edges = [wire("loans", "filter"), wire("filter", "strict", "result"), wire("loans", "all")];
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
  const pick = async (id: string, title: string) => {
    await page.getByRole("button", { name: t("pipeline.fit") }).click();
    await node(id).click({ position: { x: 20, y: 8 } });
    await expect(panel.getByRole("heading", { name: title, exact: true })).toBeVisible();
  };
  await expect(node("filter")).toBeVisible();
  await hideResults(page, t);

  // by default nothing is left to save
  await run.click();
  await expect(node("filter")).toContainText(t("pipeline.state_failed"));
  await expect(node("strict")).toContainText(t("pipeline.state_blocked"));
  await expect(results.getByRole("button", { name: t("pipeline.publish") })).toBeDisabled();

  // the other branch goes on, and it is saved once it is confirmed
  await page.getByRole("button", { name: t("pipeline.runOptions") }).click();
  await expectAccessible(page, "the menu of what happens when a step fails");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-policy.png` });
  await page.getByRole("menuitemradio", { name: t("pipeline.policy_fail_branch") }).click();
  await run.click();
  await expect(node("all")).toContainText(rows(3));
  await expect(node("strict")).toContainText(t("pipeline.state_blocked"));
  await results.getByRole("button", { name: t("pipeline.publish") }).click();
  const publish = page.getByRole("dialog", { name: t("pipeline.publishTitle") });
  await publish.getByRole("textbox", { name: t("folders.path") }).fill(out);
  await publish.getByRole("button", { name: t("folders.go"), exact: true }).click();
  const save = publish.getByRole("button", { name: t("pipeline.publishAction"), exact: true });
  await expect(save).toBeDisabled();
  await expectAccessible(page, "saving a run that was done in part");
  await publish.getByRole("checkbox", { name: t("pipeline.publishPartialAccept") }).check();
  await save.click();
  await expect(publish.getByText(t("pipeline.published", { count: 1 }))).toBeVisible();
  expect(readFileSync(join(out, "all.csv"), "utf-8").trim().split(/\r?\n/)).toHaveLength(4);
  await publish.getByRole("button", { name: t("common.close"), exact: true }).last().click();

  // another node in its place, and the node says so
  await pick("filter", filter);
  await panel.getByRole("combobox", { name: t("pipeline.fallback"), exact: true }).selectOption("connection");
  await panel.getByRole("combobox", { name: t("pipeline.fallbackFrom"), exact: true }).selectOption({ label: "Backup" });
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(4);
  await run.click();
  await expect(node("filter")).toContainText(t("pipeline.state_fallback"));
  await expect(node("strict")).toContainText(rows(1));
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  await results.getByRole("tab", { name: t("pipeline.tab_logs") }).click();
  await expect(results.getByText(t("pipeline.usedInstead", { name: "Backup" }))).toBeVisible();
  await expectAccessible(page, "a node with an alternative");
  await panel.getByRole("group", { name: t("pipeline.ifFails") }).scrollIntoViewIfNeeded();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-fallback.png` });

  // the file is not there: the node waits, and goes on when it is back
  await pick("loans", "Loans");
  await panel.getByRole("spinbutton", { name: t("pipeline.retries") }).fill("10");
  await page.keyboard.press("Tab");
  await panel.getByRole("spinbutton", { name: t("pipeline.waitSeconds") }).fill("2");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();
  // where it was imported from, or its copy in the project
  const { manifest } = await api("GET", "/project");
  const source = manifest.datasets.find((item: { name: string }) => item.name === "Loans").source as string;
  const file = resolve(folder, manifest.sources[source].path as string);
  renameSync(file, `${file}.away`);
  await run.click();
  await expect(node("loans")).toContainText(t("pipeline.state_retrying"));
  renameSync(`${file}.away`, file);
  await expect(node("loans")).toContainText(rows(3), { timeout: 15_000 });
  await expect(run).toBeVisible();

  // what was run, with what it wrote and what failed
  await results.getByRole("tab", { name: t("pipeline.tab_history") }).click();
  const history = results.getByRole("table");
  await expect(history.getByRole("row")).toHaveCount(5);
  // it depends on how long the file was away
  const retried = new RegExp([1, 2].map((count) => pattern(t, "pipeline.nodeRetried", ["times"], { name: "Loans", count }).source).join("|"));
  await expect(history.getByText(join(out, "all.csv"))).toBeVisible();
  await expect(history.getByText(retried)).toBeAttached();
  await expect(history.getByText(t("pipeline.nodeUsedInstead", { name: filter, other: "Backup" })).first()).toBeAttached();
  await expectAccessible(page, "the history of runs");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-history.png` });
});
