import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, PYTHON, test } from "./fixtures";
import { chooseFile, expectRows, hideResults, importIt, openModule, save, workspace } from "./steps";
import { number, type Texts } from "./texts";

/**
 * The reference case of the Pipeline Builder: loans and clients, each cleaned on its own (the loans with a saved
 * pipeline, the clients with the history of their dataset), joined, and then two results: the balance by segment and a
 * validation. The files hold a repeated loan, one that does not count and a repeated client: any cleaning left out
 * changes the totals.
 */
const LOANS = "loan_id,client_id,balance\n1,10,100\n2,20,200\n3,10,300\n3,10,300\n4,20,-5\n";
const CLIENTS = "client_id,segment\n10,Retail\n20,Commercial\n10,Retail\n";
const TOTALS = [["Commercial", "200"], ["Retail", "400"]];

interface Document {
  definition: { nodes: { id: string; kind: string; label?: string; config: Record<string, unknown> }[]; edges: { to: { node: string; port: string } }[] };
  presentation: Record<string, unknown> & { groups: { nodes: string[] }[]; annotations: { type: string }[] };
}

const csv = (path: string) => readFileSync(path, "utf-8").trim().split(/\r?\n/).slice(1).map((line) => line.split(",")).sort();

/** Puts a node of a menu under the one selected. */
async function add(page: Page, t: Texts, family: string, entry: string) {
  const palette = page.getByRole("region", { name: t("pipeline.palette") });
  await palette.getByRole("button", { name: t(`pipeline.group${family}`), exact: true }).click();
  await palette.getByRole("group", { name: t(`pipeline.group${family}`) }).getByRole("button", { name: entry, exact: true }).click();
}

test("loans and clients: two sources cleaned, joined, checked and saved, and the same from Core", async ({ page, t, api, server, operation }) => {
  test.setTimeout(150_000);
  const name = `Cartera ${test.info().project.name}`;
  const [data, out] = [join(server.dir, "data"), join(server.dir, "out")];
  for (const path of [data, out]) mkdirSync(path, { recursive: true });
  writeFileSync(join(data, "Loans.csv"), LOANS);
  writeFileSync(join(data, "Clients.csv"), CLIENTS);
  const folder = await newProject(page, api, server, name);
  for (const file of ["Loans", "Clients"]) await importIt(page, t, await chooseFile(page, t, `${file}.csv`, data), file);

  // what is reused: a saved pipeline, whose dataset stays as it was, and the clients with their own history
  const datasets = (await api("GET", "/project")).manifest.datasets as { id: string; name: string }[];
  const [loans, clients] = ["Loans", "Clients"].map((item) => datasets.find((entry) => entry.name === item)!.id);
  await api("POST", `/datasets/${loans}/steps`, { function: "drop_duplicates", kwargs: {} });
  await api("POST", `/datasets/${loans}/steps`, { function: "filter_rows", kwargs: { where: "balance > 0" } });
  await api("POST", "/pipelines", { dataset_id: loans, name: "Limpiar cartera" });
  await api("POST", `/datasets/${loans}/undo`);
  await api("POST", `/datasets/${loans}/undo`);
  await api("POST", `/datasets/${clients}/steps`, { function: "drop_duplicates", kwargs: {} });
  await page.reload();

  await openModule(page, t, "pipelineBuilder");
  await page.getByRole("button", { name: t("pipeline.new"), exact: true }).click();
  const create = page.getByRole("dialog", { name: t("pipeline.newTitle") });
  await create.getByRole("textbox", { name: t("pipeline.name") }).fill("Cartera");
  await create.getByRole("button", { name: t("pipeline.create") }).click();
  await expect(page.getByRole("combobox", { name: t("pipeline.workflow") })).toBeVisible();
  await hideResults(page, t);

  const id = (await api("GET", "/project")).manifest.workflows[0].id as string;
  const read = async () => (await api<{ document: Document }>("GET", `/workflows/${id}`)).document;
  const canvas = page.locator(".react-flow");
  const boxes = page.locator(".react-flow__node-step");
  const node = (title: string) => boxes.filter({ hasText: title });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const fit = () => page.getByRole("button", { name: t("pipeline.fit") }).click();
  const pick = async (title: string) => {
    await fit();
    await node(title).click({ position: { x: 20, y: 8 } });
    await expect(panel.getByRole("heading", { name: title, exact: true })).toBeVisible();
  };
  const feed = (port: string, from: string) =>
    panel.getByRole("combobox", { name: port, exact: true }).selectOption({ label: from });
  const names = { join: await operation("join"), sum: await operation("aggregate"), check: await operation("validate") };
  const input = t("pipeline.input");
  const listed = async (parameter: string, value: unknown) => {
    await panel.getByRole("button", { name: t("pipeline.editParameter", { name: parameter }) }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("group", { name: new RegExp(`^${parameter}\\b`) }).getByRole("textbox").first().fill(JSON.stringify(value));
    await dialog.getByRole("button", { name: t("common.save") }).click();
    await expect(dialog).toBeHidden();
  };

  // the graph, from top to bottom
  await add(page, t, "Sources", "Loans");
  await add(page, t, "Subpipelines", "Limpiar cartera");
  await expect(boxes).toHaveCount(2);
  await feed(input, "Loans");
  await canvas.click({ position: { x: 30, y: 30 } });
  await add(page, t, "Sources", "Clients");
  await add(page, t, "Combine", names.join);
  await feed(t("pipeline.inputFrom", { port: t("pipeline.port_left") }), "Limpiar cartera");
  await feed(t("pipeline.inputFrom", { port: t("pipeline.port_right") }), "Clients");
  await panel.getByRole("group", { name: /^on\b/ }).getByRole("checkbox", { name: "client_id" }).check();
  await panel.getByRole("combobox", { name: "how" }).selectOption("left");
  await add(page, t, "Transform", names.sum);
  await feed(input, names.join);
  await panel.getByRole("group", { name: /^group_by\b/ }).getByRole("checkbox", { name: "segment" }).check();
  await listed("aggs", { column: "balance", func: "sum", alias: "total" });
  await add(page, t, "Output", t("pipeline.outputNode"));
  await feed(input, names.sum);
  await panel.getByRole("textbox", { name: t("pipeline.outputName") }).fill("totals");
  await page.keyboard.press("Tab");
  await pick(names.join);
  await add(page, t, "Validate", names.check);
  await feed(input, names.join);
  await panel.getByRole("button", { name: t("rules.add") }).click();
  const rule = page.getByRole("dialog", { name: t("rules.addTitle") });
  await rule.getByRole("checkbox", { name: "segment" }).check(); // no missing values, the first type
  await rule.getByRole("button", { name: t("common.save") }).click();
  await expect(rule).toBeHidden();
  await add(page, t, "Output", t("pipeline.outputNode"));
  await feed(input, names.check);
  await panel.getByRole("textbox", { name: t("pipeline.outputName") }).fill("checked");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();
  await expect(boxes).toHaveCount(8);

  // documented: the loans and their cleaning in a group, and a note
  await pick("Loans");
  await node("Limpiar cartera").click({ position: { x: 20, y: 8 }, modifiers: ["Control"] });
  await panel.getByRole("button", { name: t("pipeline.groupSelection"), exact: true }).click();
  await panel.getByRole("textbox", { name: t("pipeline.label") }).fill("Limpieza");
  await page.keyboard.press("Tab");
  await canvas.click({ position: { x: 30, y: 30 } });
  await add(page, t, "Document", t("pipeline.note"));
  await panel.getByRole("textbox", { name: t("pipeline.noteText") }).fill("Saldo por segmento");
  await page.keyboard.press("Tab");
  await fit();
  await expect.poll(async () => (await read()).presentation.annotations.length).toBe(1);

  // a preview of the join, then only what it needs, then everything
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  const rows = (count: number) => t("pipeline.rowCount", { count, total: number(t, count) });
  await pick(names.join);
  await expect(results.getByTitle(t("pipeline.badgeHelp_allRows"))).toBeVisible();
  await expect(node(names.join)).toContainText(rows(3));
  await page.getByRole("button", { name: t("pipeline.runOptions") }).click();
  await page.getByRole("menuitem", { name: t("pipeline.runUntil", { name: names.join }) }).click();
  await expect(results.getByTitle(t("pipeline.badgeHelp_complete"))).toBeVisible();
  await expect(node("totals")).toContainText(t("pipeline.state_ready"));
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await expect(node("totals")).toContainText(rows(2));
  await expect(node("checked")).toContainText(rows(3));
  await pick("totals");
  await expect(results.getByRole("row", { name: "Retail 400" })).toBeVisible();
  await expect(results.getByRole("row", { name: "Commercial 200" })).toBeVisible();
  await expectAccessible(page, "the whole case, run");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-mvp.png` });

  // both results to files, over which the project keeps no hold; one goes on in Data Cleaning
  await results.getByRole("button", { name: t("pipeline.publish") }).click();
  const publish = page.getByRole("dialog", { name: t("pipeline.publishTitle") });
  await publish.getByRole("textbox", { name: t("folders.path") }).fill(out);
  await publish.getByRole("button", { name: t("folders.go"), exact: true }).click();
  await expect(publish.getByRole("checkbox")).toHaveCount(2);
  await expectAccessible(page, "saving the results");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-publish.png` });
  await publish.getByRole("button", { name: t("pipeline.publishAction"), exact: true }).click();
  await expect(publish.getByText(t("pipeline.published", { count: 2 }))).toBeVisible();
  expect(csv(join(out, "totals.csv")).map((row) => [row[0], String(Number(row[1]))])).toEqual(TOTALS);
  expect(csv(join(out, "checked.csv"))).toHaveLength(3);
  const drawn = await read();
  await publish.getByRole("button", { name: t("pipeline.openNamed", { name: "totals" }) }).click();
  await expectRows(page, t, 2);
  await expect(workspace(page, t).getByRole("list", { name: t("workspace.datasets") })).toContainText("totals");

  // saved, closed and opened: the same graph, groups, notes and places
  await save(page, t);
  await page.getByRole("banner").getByRole("button", { name: t("topbar.home"), exact: true }).click();
  await page.getByRole("table").getByRole("button", { name, exact: true }).click();
  await page.getByRole("dialog", { name: t("modulePicker.title") }).getByRole("button", { name: t("modulePicker.open") }).click();
  await openModule(page, t, "pipelineBuilder");
  await expect(boxes).toHaveCount(8);
  await expect(page.locator(".react-flow__node-group")).toHaveCount(1);
  await expect(page.getByText("Saldo por segmento")).toBeVisible();
  const again = await read();
  expect(again.definition).toEqual(drawn.definition);
  expect({ ...again.presentation, viewport: null }).toEqual({ ...drawn.presentation, viewport: null });
  // what was reused is as it was
  const saved = (await api("GET", "/project")).manifest.pipelines as { path: string }[];
  expect(JSON.parse(readFileSync(join(folder, saved[0].path), "utf-8")).steps.map((step: { function: string }) => step.function))
    .toEqual(["drop_duplicates", "filter_rows"]);
  const after = (await api("GET", "/project")).manifest.datasets as { id: string; steps: unknown[] }[];
  expect([loans, clients].map((item) => after.find((entry) => entry.id === item)!.steps.length)).toEqual([0, 1]);

  // the exported file gives the same with Core alone, in a process that never loads this app
  await api("POST", `/workflows/${id}/export`, { folder: out, name: "cartera", overwrite: false });
  const program = [
    "import sys", "from databroom import workflow as wf",
    "result = wf.run_workflow(wf.load_workflow(sys.argv[1]))",
    "assert result.status == 'success', [n.message for n in result.nodes.values()]",
    "key = next(k for k, v in result.outputs.items() if v == 'totals')",
    "wf.publish_outputs(result, {key: sys.argv[2]})",
    "assert not any(name.split('.')[0] == 'databroom_gui' for name in sys.modules)",
  ].join("\n");
  execFileSync(PYTHON, ["-c", program, join(out, "cartera.json"), join(out, "core.csv")], { cwd: out });
  expect(csv(join(out, "core.csv")).map((row) => [row[0], String(Number(row[1]))])).toEqual(TOTALS);
});
