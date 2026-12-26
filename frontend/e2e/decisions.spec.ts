import { existsSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test, type Api } from "./fixtures";
import { dataFile, hideResults } from "./steps";
import { number } from "./texts";

interface Node {
  id: string;
  kind: string;
  label?: string;
  config: Record<string, unknown>;
  bindings?: Record<string, unknown>;
}
interface Definition {
  parameters: unknown[];
  nodes: Node[];
  edges: unknown[];
}
interface Workflow {
  id: string;
  revision: string;
  document: { definition: Definition; presentation: Record<string, unknown>; execution: Record<string, unknown> };
}

const SIZE = { measure: "size", type: "integer" };
const wire = (from: string, port: string, to: string, into = "input", order?: number) =>
  ({ id: `${from}-${to}`, from: { node: from, port }, to: { node: to, port: into }, ...(order === undefined ? {} : { order }) });
const box = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

/** A project with the twelve sales and a workflow of this shape, open in Pipeline Builder. */
async function open(page: Page, api: Api, definition: Partial<Definition>, positions: Record<string, { x: number; y: number }>) {
  await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Decisiones" });
  const { document } = workflow;
  document.definition = { ...document.definition, ...definition };
  document.presentation = { positions };
  document.execution = { ...document.execution, mode: "manual" };
  await api("PUT", `/workflows/${workflow.id}`, { document, revision: workflow.revision });
  await page.goto("/m/pipeline-builder");
  const read = async () => (await api<Workflow>("GET", `/workflows/${workflow.id}`)).document.definition;
  return { read, node: async (id: string) => (await read()).nodes.find((item) => item.id === id)! };
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
};

test("branches: a switch that chooses by a value or by conditions, and what joins them", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Decisiones ${test.info().project.name}`);
  const filter = (id: string, label: string, where: string): Node =>
    ({ id, kind: "operation", label, config: { operation: "filter_rows", kwargs: { where } } });
  const { node, read } = await open(page, api, {
    parameters: [{ id: "sede", type: "string", default: "Cali", choices: ["Cali", "Bogotá", "Pasto"] }],
    nodes: [
      { id: "s", kind: "source", config: { source: "ventas" } },
      {
        id: "d", kind: "switch", label: "Según la sede", bindings: { value: { parameter: "sede" } },
        config: { mode: "value", cases: [{ id: "c1", label: "Sur", values: ["Cali"] }, { id: "c2", values: ["Bogotá"] }] },
      },
      filter("a", "Ventas de Cali", "ciudad == 'Cali'"), filter("b", "Ventas de Bogotá", "ciudad == 'Bogotá'"),
      { id: "j", kind: "select", label: "La sede", config: {} },
      { id: "o", kind: "output", config: { name: "sede" } }, { id: "x", kind: "output", config: { name: "bogota" } },
    ],
    edges: [
      wire("s", "dataset", "d"), wire("d", "case:c1", "a"), wire("d", "case:c2", "b"), wire("a", "result", "j", "inputs", 0),
      wire("b", "result", "j", "inputs", 1), wire("j", "result", "o"), wire("b", "result", "x"),
    ],
  }, {
    s: { x: 120, y: 0 }, d: { x: 100, y: 110 }, a: { x: 0, y: 300 }, b: { x: 280, y: 300 }, j: { x: 100, y: 430 }, o: { x: 100, y: 550 },
    x: { x: 380, y: 430 },
  });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  await hideResults(page, t);

  // by a value: what is compared is in the node, and each output says its values
  await expect(box(page, "d")).toContainText(t("flow.mode_value"));
  await expect(box(page, "d")).toContainText("Bogotá");
  await expect(box(page, "d").getByRole("listitem")).toHaveCount(0);
  await box(page, "d").click({ position: { x: 24, y: 14 } });
  await expect(panel.getByText(t("flow.uncovered", { count: 1, values: "Pasto" }))).toBeVisible();
  await expectAccessible(page, "a switch by a value");
  await shot(page, "switch-value");

  // a run goes through one branch; the other one is not a failure, and the select takes the one that ran
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  const rows = (count: number) => t("pipeline.rowCount", { count, total: number(t, count) });
  await expect(box(page, "o")).toContainText(rows(5));
  await expect(box(page, "b")).toContainText(t("pipeline.state_skipped"));
  await expect(box(page, "x")).toContainText(t("pipeline.state_skipped"));
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await expect(results.getByText(t("flow.choseWith", { port: "Sur", values: "sede = Cali" }).split(",")[0])).toBeVisible();
  await box(page, "b").click({ position: { x: 24, y: 14 } });
  await expect(results.getByText(t("flow.skippedBy", { decision: "Según la sede", port: "Sur" }))).toBeVisible();
  await expectAccessible(page, "a branch that did not run");
  await shot(page, "branch-skipped");
  await results.getByRole("button", { name: t("flow.previewAnyway") }).click();
  await expect(results.getByText(t("flow.notChosen"))).toBeVisible();
  await expect(results.getByRole("region", { name: t("pipeline.rowsOf", { name: "Ventas de Bogotá" }) })).toBeVisible();
  await expectAccessible(page, "a branch that was not chosen, in a preview");

  // what did not run is not saved
  await results.getByRole("button", { name: t("pipeline.publish") }).click();
  const publish = page.getByRole("dialog", { name: t("pipeline.publishTitle") });
  await expect(publish.getByText(t("flow.outputsNotPublished", { names: "bogota" }))).toBeVisible();
  await expect(publish.getByRole("checkbox")).toHaveCount(1);
  await expectAccessible(page, "saving with a branch that did not run");
  await publish.getByRole("textbox", { name: t("folders.path") }).fill(server.projects);
  await publish.getByRole("button", { name: t("folders.go"), exact: true }).click();
  await publish.getByRole("button", { name: t("pipeline.publishAction"), exact: true }).click();
  await expect(publish.getByText(t("pipeline.published", { count: 1 }))).toBeVisible();
  expect(existsSync(join(server.projects, "sede.csv"))).toBe(true);
  expect(existsSync(join(server.projects, "bogota.csv"))).toBe(false);
  await publish.getByRole("button", { name: t("common.close") }).first().click();
  await results.getByRole("button", { name: t("pipeline.hideResults") }).click();

  // by conditions: the same node chooses the same, and now says an ordered list
  await box(page, "d").click({ position: { x: 24, y: 14 } });
  await panel.getByRole("radio", { name: new RegExp(`^${t("flow.mode_conditions")}`) }).click(); // it changes once Core has read it
  await expect(box(page, "d")).toContainText(t("flow.mode_conditions"));
  await expect(box(page, "d").getByRole("listitem")).toHaveText(["sede == 'Cali'", "sede == 'Bogotá'"]);
  expect((await read()).edges).toHaveLength(7);
  const second = panel.getByRole("textbox", { name: t("flow.caseCondition", { number: 2 }) });
  await second.fill("n_rows >");
  await second.blur();
  await expect(panel.getByRole("alert").first()).toBeVisible(); // what is wrong is not kept, and stays to be corrected
  await second.fill("n_rows > 10");
  await second.blur();
  await expect.poll(async () => (await node("d")).bindings).toEqual({ sede: { parameter: "sede" }, n_rows: SIZE });
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await expectAccessible(page, "a switch by conditions");
  await shot(page, "switch-conditions");

  // put in order with the keyboard and with the mouse
  const order = async () => ((await node("d")).config.cases as { id: string }[]).map((item) => item.id);
  const grip = (at: number, name: string) => panel.getByRole("button", { name: t("flow.moveCase", { number: at, name }) });
  await grip(1, "Sur").focus();
  await page.keyboard.press("Space");
  await expect(page.getByText(t("flow.dnd.picked", { name: "Sur", n: 1 }))).toBeAttached();
  await expect(async () => { // the list is measured once it is picked up: an arrow in those milliseconds says nothing
    await page.keyboard.press("ArrowDown");
    await expect(page.getByText(t("flow.dnd.over", { name: "Sur", n: 2 }))).toBeAttached({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press("Space");
  await expect.poll(order).toEqual(["c2", "c1"]);
  await expect(box(page, "d").getByRole("listitem")).toHaveText(["n_rows > 10", "sede == 'Cali'"]);
  const from = (await grip(2, "Sur").boundingBox())!;
  const to = (await grip(1, "n_rows > 10").boundingBox())!;
  await page.mouse.move(from.x + 6, from.y + 6);
  await page.mouse.down();
  await page.mouse.move(from.x + 6, from.y - 20, { steps: 4 });
  await page.mouse.move(to.x + 6, to.y + 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(order).toEqual(["c1", "c2"]);

  // both are met: the first one wins, and the other one is said
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await expect(box(page, "o")).toContainText(rows(5));
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  await expect(results.getByText(t("flow.alsoMet", { names: "n_rows > 10" }))).toBeVisible();

  // back to a value: what cannot be said as one is told before it goes
  await panel.getByRole("radio", { name: new RegExp(`^${t("flow.mode_value")}`) }).click();
  const losing = page.getByRole("dialog", { name: t("flow.losingTitle") });
  await expect(losing.getByText("n_rows > 10")).toBeVisible();
  await expectAccessible(page, "what a change of mode loses");
  await losing.getByRole("button", { name: t("common.cancel") }).click();
  await expect(box(page, "d")).toContainText(t("flow.mode_conditions"));

  // the columns the result has whichever branch runs
  await results.getByRole("button", { name: t("pipeline.hideResults") }).click();
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await box(page, "j").click({ position: { x: 24, y: 14 } });
  await panel.getByRole("checkbox", { name: t("flow.fillColumns") }).click();
  await expect.poll(async () => (await node("j")).config.expected_columns).toEqual([
    { name: "cliente", type: "text" }, { name: "ciudad", type: "text" }, { name: "monto", type: "integer" },
  ]);
  await expectAccessible(page, "the columns of a select");
  await shot(page, "select");
});

test("an assert: rules with a form or as JSON, and the rows that do not meet them", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Reglas ${test.info().project.name}`);
  const { read } = await open(page, api, {
    nodes: [{ id: "s", kind: "source", config: { source: "ventas" } }, { id: "o", kind: "output", config: { name: "revisadas" } }],
    edges: [],
  }, { s: { x: 0, y: 0 }, o: { x: 0, y: 340 } });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const bar = page.getByRole("region", { name: t("pipeline.palette") });
  await hideResults(page, t);

  await box(page, "s").click({ position: { x: 24, y: 14 } });
  await bar.getByRole("button", { name: t("flow.group"), exact: true }).click();
  await expectAccessible(page, "the decisions to add");
  await shot(page, "decisions");
  await bar.getByRole("button", { name: t("flow.add_assert"), exact: true }).click();
  await expect.poll(async () => (await read()).nodes.length).toBe(3);
  const { id } = (await read()).nodes.at(-1)!;
  const checks = async () => (await read()).nodes.find((item) => item.id === id)!.config.checks as Record<string, unknown>[];
  expect(await checks()).toMatchObject([{ type: "table", expr: "n_rows > 0", severity: "critical" }]);
  const input = panel.getByRole("combobox", { name: t("pipeline.input"), exact: true });
  if (await input.inputValue() === "") await input.selectOption({ label: "ventas" });
  await box(page, "o").click({ position: { x: 24, y: 14 } });
  const title = await box(page, id).getAttribute("data-id").then(() => t("pipeline.kind_assert"));
  await panel.getByRole("combobox", { name: t("pipeline.input"), exact: true })
    .selectOption({ label: t("flow.outputOf", { name: title, port: t("pipeline.port_data") }) });
  await box(page, id).click({ position: { x: 24, y: 14 } });

  // the form says what is missing, where it is
  const add = async () => {
    await panel.getByRole("button", { name: t("rules.add") }).click();
    return page.getByRole("dialog", { name: t("rules.addTitle") });
  };
  const form = await add();
  await form.getByRole("combobox", { name: t("rules.type") }).selectOption("range");
  await form.getByRole("checkbox", { name: "monto" }).check();
  await form.getByRole("button", { name: t("common.save") }).click();
  await expect(form.getByRole("textbox", { name: t("rules.field_min") })).toBeFocused();
  await expectAccessible(page, "a rule that is not right yet");
  await form.getByRole("textbox", { name: t("rules.field_min") }).fill("100");
  await form.getByRole("combobox", { name: t("rules.outcome") }).selectOption("both");
  await form.getByRole("spinbutton", { name: t("rules.limit_warning") }).fill("10");
  await form.getByRole("spinbutton", { name: t("rules.limit_critical") }).fill("30");
  await expectAccessible(page, "the form of a rule");
  await shot(page, "rule-form");
  await form.getByRole("button", { name: t("common.save") }).click();
  await expect(form).toBeHidden();
  expect((await checks())[1]).toEqual({ type: "range", column: "monto", min: 100, limits: { warning: 10, critical: 30 } });

  // the same rules as text
  await panel.getByText(t("rules.advanced")).click();
  const json = panel.getByRole("textbox", { name: t("rules.json") });
  const kept = await json.inputValue();
  await json.fill(kept.replace('"range",', '"range"'));
  await panel.getByRole("button", { name: t("rules.apply") }).click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(json).toBeFocused();
  expect(await checks()).toHaveLength(2);
  await expectAccessible(page, "rules that are not JSON");
  await shot(page, "rules-json");
  await json.fill(kept.replace('"range",', '"range",\n    "name": "Venta mínima",'));
  await panel.getByRole("button", { name: t("rules.apply") }).click();
  await expect(panel.getByText("Venta mínima", { exact: true })).toBeVisible(); // in the list, not in the text just written
  await panel.getByText(t("rules.advanced")).click();

  // 5 of 12 are under 100: more than 30 %, so the table does not go on
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await expect(box(page, id)).toContainText(t("pipeline.state_failed"));
  const table = results.getByRole("region", { name: t("rules.results") });
  await expect(table.getByText(t("rules.notMet_critical"))).toBeVisible();
  await table.getByRole("button", { name: "Venta mínima" }).click();
  const failing = results.getByRole("region", { name: t("rules.rowsOf", { name: "Venta mínima" }) });
  await expect(failing.getByRole("row", { name: /Pedro/ })).toBeVisible();
  await expect(failing.getByRole("row")).toHaveCount(6);
  await expect(results.getByRole("button", { name: t("rules.hideRows") })).toBeFocused();
  await expectAccessible(page, "what each rule gave");
  await shot(page, "rules-failing");
  await page.keyboard.press("Enter");
  await expect(table.getByRole("button", { name: "Venta mínima" })).toBeFocused();
  await shot(page, "rules-results");

  // it only warns now: the table goes on, and it is said
  await panel.getByRole("button", { name: t("rules.edit", { name: "Venta mínima" }) }).click();
  const edit = page.getByRole("dialog", { name: t("rules.editTitle") });
  await edit.getByRole("combobox", { name: t("rules.outcome") }).selectOption("warning");
  await edit.getByRole("button", { name: t("common.save") }).click();
  await expect(edit).toBeHidden();
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await expect(box(page, id)).toContainText(t("pipeline.state_warned"));
  await expect(box(page, "o")).toContainText(t("pipeline.rowCount", { count: 12, total: number(t, 12) }));
  await expectAccessible(page, "a run with warnings");
  await shot(page, "run-warned");
});
