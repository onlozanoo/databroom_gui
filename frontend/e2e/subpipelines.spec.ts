import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test, type Api } from "./fixtures";
import { dataFile, hideResults, openModule } from "./steps";

interface Node {
  id: string;
  kind: string;
  label?: string;
  config: Record<string, unknown>;
}
interface Workflow {
  id: string;
  revision: string;
  document: { definition: { nodes: Node[]; edges: unknown[] }; presentation: Record<string, unknown> };
}
interface Run {
  run_id: string;
  status: string;
  nodes: { node_id: string; code?: string | null }[];
}

const wire = (from: string, to: string) => ({
  id: `${from}-${to}`, from: { node: from, port: from === "s" ? "dataset" : "result" }, to: { node: to, port: "input" },
});
const row = (ids: string[]) => Object.fromEntries(ids.map((id, index) => [id, { x: 0, y: index * 140 }]));
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

/** A run of the workflow as it is now, and the rows that reach its output. */
async function run(api: Api, id: string): Promise<{ status: string; codes: (string | null | undefined)[]; rows: unknown }> {
  const { revision } = await api<Workflow>("GET", `/workflows/${id}`);
  const done = await api<Run>("POST", `/workflows/${id}/run`, { revision });
  const rows = done.status === "success" ? (await api("GET", `/workflows/${id}/runs/${done.run_id}/rows?node=o`)).rows : null;
  return { status: done.status, codes: done.nodes.map((item) => item.code), rows };
}

test("steps used again: pipelines, histories, a validation and a group as nodes", async ({ page, t, api, server, operation }) => {
  await newProject(page, api, server, `Subpipelines ${test.info().project.name}`);
  const dataset = (await api("POST", "/datasets/import", { path: dataFile("ventas.csv") })).manifest.ui.active_dataset;
  await api("POST", `/datasets/${dataset}/steps`, { function: "drop_duplicates", kwargs: {} });
  await api("POST", `/datasets/${dataset}/steps`, { function: "filter_rows", kwargs: { where: "monto > 100" } });
  await api("POST", "/pipelines", { dataset_id: dataset, name: "Limpieza mensual" });

  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Reutilizar" });
  const filter = (id: string, where: string): Node => ({ id, kind: "operation", config: { operation: "filter_rows", kwargs: { where } } });
  workflow.document.definition = {
    ...workflow.document.definition,
    nodes: [
      { id: "s", kind: "source", config: { source: "ventas" } }, filter("a", "monto > 50"), filter("b", "monto > 100"),
      { id: "o", kind: "output", config: { name: "result" } },
    ],
    edges: [wire("s", "a"), wire("a", "b"), wire("b", "o")],
  };
  workflow.document.presentation = {
    positions: row(["s", "a", "b", "o"]), groups: [{ id: "g", label: "Solo grandes", nodes: ["a", "b"] }],
  };
  await api("PUT", `/workflows/${workflow.id}`, { document: workflow.document, revision: workflow.revision });
  const nodes = async () => (await api<Workflow>("GET", `/workflows/${workflow.id}`)).document.definition.nodes;
  const before = await run(api, workflow.id);
  expect(before.status).toBe("success");

  await page.goto("/m/pipeline-builder");
  await hideResults(page, t);
  const bar = page.getByRole("region", { name: t("pipeline.palette") });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const insert = async (family: string, entry: string) => {
    await bar.getByRole("button", { name: family, exact: true }).click();
    await bar.getByRole("button", { name: entry, exact: true }).click();
  };

  // the group becomes one node that gives the same, in one change
  await expect(node(page, "g")).toBeVisible();
  await node(page, "g").click({ position: { x: 90, y: 10 } });
  await panel.getByRole("button", { name: t("pipeline.toSubpipeline") }).click();
  await expect.poll(async () => (await nodes()).map((item) => item.kind).sort()).toEqual(["output", "source", "subpipeline"]);
  await expect(panel.getByRole("heading", { name: "Solo grandes" })).toBeVisible();
  await expect(page.locator(".react-flow__node-group")).toHaveCount(0);
  await expectAccessible(page, "a subpipeline and its steps");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-subpipeline.png` });
  expect((await run(api, workflow.id)).rows).toEqual(before.rows);
  await page.getByRole("button", { name: t("pipeline.undo") }).click();
  await expect.poll(async () => (await nodes()).length).toBe(4);
  await expect(page.locator(".react-flow__node-group")).toHaveCount(1);

  // a source is not a step: it is said, and nothing changes
  await node(page, "s").click();
  await page.keyboard.down("Control");
  await node(page, "a").locator("[data-kind]").click({ position: { x: 24, y: 14 } });
  await node(page, "b").locator("[data-kind]").click({ position: { x: 24, y: 14 } });
  await page.keyboard.up("Control");
  await panel.getByRole("button", { name: t("pipeline.toSubpipeline") }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await nodes()).toHaveLength(4);

  // a copy of a saved pipeline and of the steps of a dataset
  await bar.getByRole("button", { name: t("pipeline.groupSubpipelines"), exact: true }).click();
  await expectAccessible(page, "the subpipelines to add");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-subpipelines.png` });
  await bar.getByRole("button", { name: "Limpieza mensual", exact: true }).click();
  await expect.poll(async () => (await nodes()).at(-1)!.label).toBe("Limpieza mensual");
  await insert(t("pipeline.groupSubpipelines"), t("pipeline.stepsOf", { name: "ventas" }));
  await expect.poll(async () => (await nodes()).length).toBe(6);
  const copies = (await nodes()).slice(-2).map((item) => (item.config.pipeline as { steps: { function: string }[] }).steps);
  expect(copies.map((steps) => steps.map((item) => item.function))).toEqual(Array(2).fill(["drop_duplicates", "filter_rows"]));
  await api("POST", `/datasets/${dataset}/steps`, { function: "drop_columns", kwargs: { columns: ["ciudad"] } });
  expect((await nodes()).slice(-1)[0].config.pipeline).toMatchObject({ steps: copies[1] }); // the original changed, not the copy

  // a validation, with its fields
  await insert(t("pipeline.groupValidate"), await operation("validate"));
  await expect.poll(async () => (await nodes()).at(-1)!.kind).toBe("validation");
  await expect(panel.getByRole("combobox", { name: "mode" })).toBeVisible();
  await expectAccessible(page, "a validation");
});

test("a workflow that brings code: it waits until the code is reviewed", async ({ page, t, api, server }) => {
  const name = `Código ajeno ${test.info().project.name}`;
  await newProject(page, api, server, name);
  await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  const marker = join(server.projects, `${name}.txt`);
  const source = [
    '"""Doble"""', "import pandas as pd", "", "", "def doble(df: pd.DataFrame, veces: int = 2) -> pd.DataFrame:",
    `    open(${JSON.stringify(marker)}, "a").write("x")`, '    df["monto"] = df["monto"] * veces', "    return df", "",
  ].join("\n");
  const file = join(server.projects, `${name}.json`);
  writeFileSync(file, JSON.stringify({
    format: "databroom-workflow", version: 1, id: "wf_ajeno", name: "Ajeno",
    definition: {
      parameters: [],
      nodes: [
        { id: "s", kind: "source", config: { source: "ventas" } },
        { id: "f", kind: "custom", config: { operation: "custom_function", kwargs: { name: "doble", source, params: {} } } },
        { id: "o", kind: "output", config: { name: "result" } },
      ],
      edges: [wire("s", "f"), wire("f", "o")],
    },
    presentation: { positions: row(["s", "f", "o"]) },
  }));
  const id = (await api<{ workflow: Workflow }>("POST", "/workflows/import", { path: file })).workflow.id;

  await openModule(page, t, "pipelineBuilder");
  await node(page, "f").click({ position: { x: 24, y: 14 } });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  await expect(panel.getByText(t("pipeline.notReviewed"))).toBeVisible();
  // its fields are read from the text, without running it
  await expect(panel.getByRole("spinbutton", { name: "veces" }).or(panel.getByRole("textbox", { name: "veces" }))).toBeVisible();
  await expectAccessible(page, "a node with code to review");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-untrusted.png` });
  const refused = await run(api, id);
  expect(refused.status).toBe("failed");
  expect(refused.codes).toContain("untrusted_code");
  expect(existsSync(marker)).toBe(false);

  await panel.getByRole("button", { name: t("own.review") }).click();
  const review = page.getByRole("dialog");
  await expect(review).toContainText("def doble");
  await review.getByRole("checkbox").check();
  await review.getByRole("button", { name: t("own.reviewYes") }).click();
  await expect(panel.getByText(t("pipeline.notReviewed"))).toHaveCount(0);
  expect((await run(api, id)).status).toBe("success");
  expect(existsSync(marker)).toBe(true);
});
