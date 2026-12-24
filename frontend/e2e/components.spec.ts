import { rmSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test, type Api } from "./fixtures";
import { dataFile, hideResults, openModule, workspace } from "./steps";
import type { Texts } from "./texts";

interface Component {
  id: string;
  mode: string;
  digest: string;
}
interface Node {
  id: string;
  kind: string;
  label?: string;
  config: Record<string, unknown>;
  component?: Component;
}
interface Workflow {
  id: string;
  revision: string;
  document: { definition: { nodes: Node[]; edges: unknown[] }; presentation: Record<string, unknown>; execution?: object };
}

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

/** ventas and an output, not connected, in a workflow that runs when asked. */
async function start(api: Api): Promise<string> {
  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Componentes" });
  const { document } = workflow;
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } }, { id: "o", kind: "output", config: { name: "result" } },
  ];
  document.presentation = { positions: { s: { x: 0, y: 0 }, o: { x: 0, y: 420 } } };
  document.execution = { ...document.execution, mode: "manual" };
  await api("PUT", `/workflows/${workflow.id}`, { document, revision: workflow.revision });
  return workflow.id;
}

/** The names of the columns and the rows the output gives now. */
async function output(api: Api, id: string): Promise<{ columns: string[]; total: number }> {
  const { revision } = await api<Workflow>("GET", `/workflows/${id}`);
  const run = await api("POST", `/workflows/${id}/run`, { revision });
  expect(run.status).toBe("success");
  const { columns, total } = await api("GET", `/workflows/${id}/runs/${run.run_id}/rows?node=o`);
  return { columns: columns.map((column: { name: string }) => column.name), total };
}

/** Puts ``entry`` between the source and the output, which are connected in the panel. */
async function insertBetween(page: Page, t: Texts, api: Api, id: string, family: string, entry: string): Promise<Node> {
  const bar = page.getByRole("region", { name: t("pipeline.palette") });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  await bar.getByRole("button", { name: family, exact: true }).click();
  await bar.getByRole("button", { name: entry, exact: true }).click();
  await expect(panel.getByRole("heading", { name: entry, exact: true })).toBeVisible();
  await panel.getByRole("combobox", { name: t("pipeline.input"), exact: true }).selectOption({ label: "ventas" });
  await pick(page, t, "o", "result");
  await panel.getByRole("combobox", { name: t("pipeline.input"), exact: true }).selectOption({ label: entry });
  const read = async () => (await api<Workflow>("GET", `/workflows/${id}`)).document.definition;
  await expect.poll(async () => (await read()).edges.length).toBe(2);
  return (await read()).nodes.at(-1)!;
}

async function pick(page: Page, t: Texts, id: string, title: string): Promise<void> {
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await node(page, id).click({ position: { x: 20, y: 8 } });
  await expect(page.getByRole("region", { name: t("pipeline.panel") }).getByRole("heading", { name: title, exact: true })).toBeVisible();
}

async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
}

const marked = async (step: Locator, words: string) => expect(step).toContainText(words);

test("a saved pipeline in a workflow: pinned, at another version, and always the latest", async ({ page, t, api, server }) => {
  const folder = await newProject(page, api, server, `Componentes ${test.info().project.name}`);
  await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  // the pipeline is made with another one: the steps of the source would change what it gives
  const dataset = (await api("POST", "/datasets/import", { path: dataFile("ventas.csv") })).manifest.ui.active_dataset;
  const add = (fn: string, kwargs: object) => api("POST", `/datasets/${dataset}/steps`, { function: fn, kwargs });
  const save = (overwrite = true) => api("POST", "/pipelines", { dataset_id: dataset, name: "Limpieza", overwrite });
  await add("filter_rows", { where: "monto > 100" });
  await save(false);
  await api("POST", `/datasets/${dataset}/undo`, {});
  const id = await start(api);
  await page.goto("/m/pipeline-builder");
  await hideResults(page, t);

  const made = await insertBetween(page, t, api, id, t("pipeline.groupSubpipelines"), "Limpieza");
  expect(made.component).toMatchObject({ mode: "pinned" });
  const now = async () => (await api<Workflow>("GET", `/workflows/${id}`)).document.definition.nodes.at(-1)!;
  const first = await output(api, id);
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const section = panel.getByRole("group", { name: t("pipeline.component"), exact: true });
  const mode = section.getByRole("combobox");
  const dialog = page.getByRole("dialog");
  await pick(page, t, made.id, "Limpieza");
  await expect(mode).toHaveValue("pinned");
  await expectAccessible(page, "a pinned step");
  await shot(page, "component-pinned");

  // the pipeline is saved with other steps: the step says so, and gives the same until it is told otherwise
  await add("filter_rows", { where: "monto > 150" });
  await add("drop_columns", { columns: ["ciudad"] });
  await save();
  await page.reload();
  await marked(node(page, made.id), t("pipeline.componentMark_pinnedChanged"));
  expect(await output(api, id)).toEqual(first);
  await pick(page, t, made.id, "Limpieza");
  await section.getByRole("button", { name: t("pipeline.versions") }).click();
  const changes = dialog.getByRole("region", { name: t("pipeline.changes") });
  await expect(changes).toContainText("monto > 150");
  await expect(changes).toContainText("monto > 100");
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  await expectAccessible(page, "the versions of a pipeline");
  await shot(page, "component-versions");
  await dialog.getByRole("button", { name: t("pipeline.useVersion") }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await now()).component!.digest).not.toBe(made.component!.digest);
  await expect(node(page, made.id)).not.toContainText(t("pipeline.componentMark_pinnedChanged"));
  const second = await output(api, id);
  expect(second.columns).toEqual(first.columns.filter((name) => name !== "ciudad"));
  expect(second.total).toBeLessThan(first.total);

  // undone in one go
  await page.getByRole("button", { name: t("pipeline.undo") }).click();
  await expect.poll(async () => (await now()).component!.digest).toBe(made.component!.digest);
  await marked(node(page, made.id), t("pipeline.componentMark_pinnedChanged"));

  // always the latest: first what changes, then each version that is saved
  await mode.selectOption("live");
  await expect(dialog).toContainText("monto > 150");
  await expectAccessible(page, "what changes when following the latest version");
  await dialog.getByRole("button", { name: t("pipeline.followLatest") }).click();
  await expect.poll(async () => (await now()).component!.mode).toBe("live");
  await marked(node(page, made.id), t("pipeline.componentMark_live"));
  expect(await output(api, id)).toEqual(second);
  await api("POST", `/datasets/${dataset}/undo`, {});
  await save();
  await page.reload();
  await marked(node(page, made.id), t("pipeline.componentMark_liveChanged"));
  expect((await output(api, id)).columns).toEqual(first.columns);
  await pick(page, t, made.id, "Limpieza");
  await expectAccessible(page, "a step that follows the latest version, which changed");
  await shot(page, "component-live");
  await section.getByRole("button", { name: t("pipeline.versions") }).click();
  await expect(dialog.getByRole("radio")).toHaveCount(3);
  await dialog.getByRole("button", { name: t("pipeline.markReviewed") }).click();
  await expect(node(page, made.id)).not.toContainText(t("pipeline.componentMark_liveChanged"));

  // the record of the runs says which version each one used
  await page.getByRole("button", { name: t("pipeline.showResults") }).click();
  const results = page.getByRole("region", { name: t("pipeline.results"), exact: true });
  await results.getByRole("tab", { name: t("pipeline.tab_history") }).click();
  const used = t("pipeline.ranVersion_live", { name: "Limpieza", component: "Limpieza", version: (await now()).component!.digest.slice(0, 8) });
  await expect(results.getByText(used)).toBeVisible();
  await hideResults(page, t);

  // its file is taken out of the project: the step cannot run until one of its versions is pinned
  rmSync(join(folder, (await api("GET", "/project")).manifest.pipelines[0].path));
  await page.reload();
  await marked(node(page, made.id), t("pipeline.componentMark_liveMissing"));
  await pick(page, t, made.id, "Limpieza");
  await mode.selectOption("pinned");
  await expectAccessible(page, "the versions of a pipeline that is gone");
  await dialog.getByRole("button", { name: t("pipeline.pinVersion") }).click();
  await expect.poll(async () => (await now()).component!.mode).toBe("pinned");
  expect((await output(api, id)).total).toBeGreaterThan(0);
});

const FUNCTION = (body: string, params = "veces: int = 2") => `"""Multiplicar"""
import pandas as pd


def multiplicar(df: pd.DataFrame, ${params}) -> pd.DataFrame:
    ${body}
    return df
`;

test("a function in a workflow: its next version is written in the Code module, compared and used", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Funciones ${test.info().project.name}`);
  await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  await api("POST", "/custom", { source: FUNCTION('df["monto"] = df["monto"] * veces'), scope: "project", base_sha256: null });
  const id = await start(api);
  await page.goto("/m/pipeline-builder");
  await hideResults(page, t);
  const made = await insertBetween(page, t, api, id, t("own.menu"), "Multiplicar");
  expect(made.component).toMatchObject({ mode: "pinned" });
  const now = async () => (await api<Workflow>("GET", `/workflows/${id}`)).document.definition.nodes.at(-1)!;
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  await pick(page, t, made.id, "Multiplicar");
  const field = panel.getByRole("spinbutton", { name: "veces" }).or(panel.getByRole("textbox", { name: "veces" }));
  await field.fill("3");
  await field.press("Enter");
  await expect.poll(async () => (await now()).config.kwargs).toMatchObject({ params: { veces: 3 } });

  // its field has another name in the next version, saved in the Code module
  await openModule(page, t, "code");
  const mine = workspace(page, t).getByRole("list", { name: t("own.group_project") });
  await mine.getByRole("button", { name: t("own.openNamed", { name: "Multiplicar" }) }).click();
  await page.getByRole("tabpanel").locator(".cm-content").click();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(FUNCTION('df["monto"] = df["monto"] * factor', "factor: int = 10"));
  await page.getByRole("button", { name: t("own.save"), exact: true }).click();
  await expect.poll(async () => (await api("GET", `/workflows/components/${made.component!.id}`)).versions.length).toBe(2);

  await openModule(page, t, "pipelineBuilder");
  await marked(node(page, made.id), t("pipeline.componentMark_pinnedChanged"));
  await pick(page, t, made.id, "Multiplicar");
  await panel.getByRole("button", { name: t("pipeline.versions") }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("region", { name: t("pipeline.changedCode") })).toContainText("* factor");
  await expect(dialog).toContainText(t("pipeline.fieldsAdded", { names: "factor" }));
  await expect(dialog).toContainText(t("pipeline.droppedValues", { names: "veces" })); // said before, not after
  await expectAccessible(page, "the versions of a function");
  await shot(page, "component-code");
  await dialog.getByRole("button", { name: t("pipeline.useVersion") }).click();
  await expect.poll(async () => JSON.stringify((await now()).config)).toContain("* factor");
  expect((await now()).config.kwargs).toMatchObject({ params: {} });
  await expect(panel.getByRole("spinbutton", { name: "factor" }).or(panel.getByRole("textbox", { name: "factor" }))).toBeVisible();
  expect((await output(api, id)).total).toBeGreaterThan(0);

  // a copy of its own has no versions
  await panel.getByRole("group", { name: t("pipeline.component"), exact: true }).getByRole("combobox").selectOption("embedded");
  await expect.poll(async () => (await now()).component ?? null).toBeNull();
  await expect(panel.getByText(t("pipeline.componentHelp_embedded"))).toBeVisible();
});
