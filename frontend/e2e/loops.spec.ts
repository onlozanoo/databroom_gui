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
  edges: { from: { node: string; port: string }; to: { node: string; port: string } }[];
}
interface Workflow {
  id: string;
  revision: string;
  document: { definition: Definition; presentation: Record<string, unknown>; execution: Record<string, unknown> };
}
type Positions = Record<string, { x: number; y: number }>;

const wire = (from: string, port: string, to: string, into = "input", order?: number) =>
  ({ id: `${from}-${to}`, from: { node: from, port }, to: { node: to, port: into }, ...(order === undefined ? {} : { order }) });
const box = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const TITLE = { position: { x: 24, y: 14 } };

/** A project with the twelve sales and a workflow of this shape, open in Pipeline Builder. */
async function open(page: Page, api: Api, definition: Partial<Definition>, positions: Positions, inside: Record<string, Positions> = {}) {
  await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Por ciudad" });
  const { document } = workflow;
  document.definition = { ...document.definition, ...definition };
  document.presentation = {
    positions, inside: Object.fromEntries(Object.entries(inside).map(([loop, drawn]) => [loop, { positions: drawn }])),
  };
  document.execution = { ...document.execution, mode: "manual" };
  await api("PUT", `/workflows/${workflow.id}`, { document, revision: workflow.revision });
  await page.goto("/m/pipeline-builder");
  const read = async () => (await api<Workflow>("GET", `/workflows/${workflow.id}`)).document.definition;
  const node = async (id: string) => (await read()).nodes.find((item) => item.id === id)!;
  return { read, node, body: async (id: string) => (await node(id)).config.body as Definition };
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
};

test("a loop over the groups of a column: made, seen inside and run round by round", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Bucle ${test.info().project.name}`);
  const { read, node, body } = await open(page, api, {
    nodes: [{ id: "s", kind: "source", config: { source: "ventas" } }, { id: "o", kind: "output", config: { name: "resumen" } }],
    edges: [],
  }, { s: { x: 0, y: 0 }, o: { x: 0, y: 340 } });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const bar = page.getByRole("region", { name: t("pipeline.palette") });
  const rows = (count: number) => t("pipeline.rowCount", { count, total: number(t, count) });
  const outer = page.getByRole("combobox", { name: t("pipeline.workflow"), exact: true });
  await expect(outer).toBeVisible();
  await hideResults(page, t);

  // what it goes over: with the name of its column, its value has one inside
  await box(page, "s").click(TITLE);
  await bar.getByRole("button", { name: t("flow.group"), exact: true }).click();
  await bar.getByRole("button", { name: t("loops.add"), exact: true }).click();
  await expect.poll(async () => (await read()).nodes.length).toBe(3);
  const { id } = (await read()).nodes.at(-1)!;
  await expect(box(page, id)).toContainText(t("loops.noColumn"));
  await expect(panel.getByText(t("loops.columnNeeds"))).toBeVisible();
  await panel.getByRole("combobox", { name: t("pipeline.input"), exact: true }).selectOption({ label: "ventas" });
  const column = panel.getByRole("combobox", { name: t("loops.column"), exact: true });
  await expect(column.getByRole("option", { name: "ciudad" })).toBeAttached();
  await column.selectOption("ciudad");
  await expect(panel.getByRole("textbox", { name: t("loops.variable") })).toHaveValue("ciudad");
  expect((await node(id)).config).toMatchObject({ over: { kind: "groups", column: "ciudad", type: "string" }, variable: "ciudad" });
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await expectAccessible(page, "the settings of a loop");
  await shot(page, "loop-settings");

  // its inside has its own canvas, with the way back
  await box(page, id).getByRole("button", { name: t("loops.openNamed", { name: t("pipeline.kind_for_each") }) }).click();
  const path = page.getByRole("navigation", { name: t("loops.path") });
  await expect(path.getByText(t("loops.insideOf", { name: t("pipeline.kind_for_each") }))).toBeFocused();
  const [data, output] = (await body(id)).nodes;
  await expect(box(page, data.id)).toContainText(t("loops.roundData"));
  await expect(box(page, output.id)).toBeVisible();
  await expect(box(page, "s")).toHaveCount(0);

  // a loop in a loop is offered, and it says why it cannot be
  await bar.getByRole("button", { name: t("flow.group"), exact: true }).click();
  const nested = bar.getByRole("button", { name: t("loops.add"), exact: true });
  await expect(nested).toHaveAttribute("aria-disabled", "true");
  await expectAccessible(page, "the control nodes inside a loop");
  await shot(page, "loop-nested");
  await nested.click({ force: true });
  await expect(page.getByRole("alert").getByText(t("loops.noNested"))).toBeVisible();
  await page.getByRole("alert").getByRole("button", { name: t("common.close") }).click();
  expect((await body(id)).nodes).toHaveLength(2);

  // a value of the round, and a text with it
  await box(page, data.id).click(TITLE);
  await bar.getByRole("button", { name: t("pipeline.groupValues"), exact: true }).click();
  await bar.getByRole("button", { name: t("pipeline.measure_max"), exact: true }).click();
  await expect.poll(async () => (await body(id)).nodes.length).toBe(3);
  const most = (await body(id)).nodes.at(-1)!.id;
  await panel.getByRole("combobox", { name: t("pipeline.input"), exact: true }).selectOption({ label: t("loops.roundData") });
  await expect(panel.getByRole("combobox", { name: t("pipeline.measureColumn") }).getByRole("option", { name: "monto" })).toBeAttached();
  await panel.getByRole("combobox", { name: t("pipeline.measureColumn") }).selectOption("monto");
  await bar.getByRole("button", { name: t("pipeline.groupOutput"), exact: true }).click();
  await bar.getByRole("button", { name: t("loops.show"), exact: true }).click();
  await expect.poll(async () => (await body(id)).nodes.length).toBe(4);
  const told = (await body(id)).nodes.at(-1)!.id;
  await panel.getByRole("combobox", { name: t("pipeline.input"), exact: true }).selectOption({ label: t("loops.roundData") });
  const text = panel.getByRole("textbox", { name: t("loops.text") });
  await text.fill("{ciudad}: hasta {tope:,.1f}");
  await text.blur();
  await expect(panel.getByText(t("flow.nameMissing", { name: "tope" }))).toBeVisible();
  await expect(panel.getByText(t("loops.fromRound", { name: "ciudad" }))).toBeVisible();
  await expectAccessible(page, "a text without one of its values");
  await shot(page, "loop-show");
  await panel.getByRole("button", { name: t("flow.giveValueTo", { name: "tope" }) }).click();
  const dialog = page.getByRole("dialog", { name: t("pipeline.valueOf", { name: "tope" }) });
  await dialog.getByRole("combobox", { name: t("pipeline.valueFrom") }).selectOption("node");
  await dialog.getByRole("button", { name: t("common.save") }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await body(id)).nodes.at(-1)!.bindings).toEqual({
    ciudad: { parameter: "ciudad" }, tope: { node: most },
  });

  // how the tables of the rounds go together
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await box(page, output.id).click(TITLE);
  const name = panel.getByRole("textbox", { name: t("pipeline.outputName") });
  await name.fill("Ventas");
  await name.press("Enter");
  const added = panel.getByRole("textbox", { name: t("loops.roundColumn") });
  await added.fill("vuelta");
  await added.press("Enter");
  await expect.poll(async () => (await body(id)).nodes.find((item) => item.id === output.id)!.config).toEqual({
    name: "Ventas", round_column: "vuelta",
  });
  await expectAccessible(page, "how the rounds go together");

  // one round, to see it inside
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  await page.getByRole("button", { name: t("loops.run"), exact: true }).click();
  await expect(box(page, output.id)).toContainText(rows(5));
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await box(page, told).click(TITLE);
  await expect(results.getByText("Cali: hasta 220.0")).toBeVisible();
  await expect(results.getByRole("tab", { name: t("pipeline.tab_history") })).toHaveCount(0);
  await expect(results.getByRole("button", { name: t("pipeline.publish") })).toHaveCount(0);
  await expectAccessible(page, "a round seen inside");
  await shot(page, "loop-inside");
  await page.getByRole("combobox", { name: t("loops.roundSeen") }).selectOption({ label: "2 · Bogotá" });
  await page.getByRole("button", { name: t("loops.run"), exact: true }).click();
  await expect(results.getByText("Bogotá: hasta 95.0")).toBeVisible();

  // back in the workflow: every round, all together or one by one
  await path.getByRole("button", { name: "Por ciudad" }).click();
  await expect(path).toHaveCount(0);
  await box(page, "o").click(TITLE);
  await panel.getByRole("combobox", { name: t("pipeline.input"), exact: true })
    .selectOption({ label: t("flow.outputOf", { name: t("pipeline.kind_for_each"), port: "Ventas" }) });
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await expect(box(page, "o")).toContainText(rows(12));
  await expect(box(page, id)).toContainText(t("loops.roundCount", { count: 7, total: 7 }));
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await box(page, id).click(TITLE);
  const table = results.getByRole("region", { name: t("pipeline.rowsOf", { name: "Ventas" }) });
  await expect(table.getByRole("row")).toHaveCount(13);
  await expect(table.getByRole("columnheader", { name: /vuelta/ })).toBeVisible();
  await expectAccessible(page, "what a loop gave");
  await shot(page, "loop-results");
  await results.getByRole("combobox", { name: t("loops.rowsOf"), exact: true }).selectOption({ label: "2 · Bogotá" });
  await expect(table.getByRole("row")).toHaveCount(3);
  await results.getByRole("combobox", { name: t("loops.outputShown"), exact: true }).selectOption({ label: t("loops.summary") });
  await expect(results.getByRole("region", { name: t("pipeline.rowsOf", { name: t("pipeline.kind_for_each") }) }).getByRole("row")).toHaveCount(8);
  await results.getByRole("tab", { name: t("pipeline.tab_rounds") }).click();
  const rounds = results.getByRole("region", { name: t("loops.roundsTable") });
  await expect(rounds.getByRole("row", { name: /Medellín/ })).toContainText("Medellín: hasta 250.0");
  await expectAccessible(page, "how each round went");
  await shot(page, "loop-rounds");
  await results.getByRole("tab", { name: t("pipeline.tab_logs") }).click();
  await expect(results.getByText(t("loops.saidIn", { number: 1, value: "Cali", text: "Cali: hasta 220.0" }))).toBeVisible();
  await expectAccessible(page, "the log of a loop");
  await shot(page, "loop-logs");

  // from a round to its inside
  await results.getByRole("tab", { name: t("pipeline.tab_rounds") }).click();
  await rounds.getByRole("button", { name: t("loops.lookInsideOf", { number: 3, value: "Medellín" }) }).click();
  await expect(page.getByRole("combobox", { name: t("loops.roundSeen") }).locator("option:checked")).toHaveText("3 · Medellín");
});

test("the values of the rounds go into another node, and what happens when a round fails", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Colecciones ${test.info().project.name}`);
  const { node } = await open(page, api, {
    nodes: [
      { id: "s", kind: "source", config: { source: "ventas" } },
      {
        id: "f", kind: "for_each", label: "Cada ciudad",
        config: {
          over: { kind: "groups", column: "ciudad", type: "string" }, variable: "ciudad",
          body: {
            nodes: [
              { id: "rows", kind: "loop_input", config: {} },
              {
                id: "chk", kind: "assert", label: "Al menos dos", bindings: { n_rows: { measure: "size", type: "integer" } },
                config: { checks: [{ type: "table", name: "dos ventas", expr: "n_rows > 1", severity: "critical" }] },
              },
              { id: "v", kind: "value", config: { measure: "max", column: "monto", type: "integer" } },
              { id: "o", kind: "output", config: { name: "Repetidas" } },
              { id: "c", kind: "collection", config: { name: "topes", as: "dict", type: "integer" }, bindings: { value: { node: "v" } } },
            ],
            edges: [wire("rows", "dataset", "chk"), wire("chk", "data", "v"), wire("chk", "data", "o")],
          },
        },
      },
      { id: "k", kind: "operation", label: "Con su tope", config: { operation: "replace_values", kwargs: { columns: ["ciudad"], unmapped: "null" } } },
      { id: "x", kind: "output", config: { name: "topes" } }, { id: "r", kind: "output", config: { name: "repetidas" } },
    ],
    edges: [wire("s", "dataset", "f"), wire("f", "out:o", "r"), wire("s", "dataset", "k"), wire("k", "result", "x")],
  }, { s: { x: 140, y: 0 }, f: { x: 0, y: 130 }, k: { x: 320, y: 130 }, r: { x: 0, y: 320 }, x: { x: 320, y: 320 } }, {
    f: { rows: { x: 120, y: 0 }, chk: { x: 120, y: 120 }, v: { x: 0, y: 280 }, o: { x: 260, y: 280 }, c: { x: 0, y: 400 } },
  });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const rows = (count: number) => t("pipeline.rowCount", { count, total: number(t, count) });
  await expect(box(page, "f")).toContainText("Repetidas");
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await box(page, "f").click(TITLE);

  // a preview runs one round, the one chosen
  await page.getByRole("button", { name: t("pipeline.runOptions") }).click();
  await page.getByRole("menuitem", { name: t("pipeline.runPreview", { name: "Cada ciudad" }) }).click();
  const table = results.getByRole("region", { name: t("pipeline.rowsOf", { name: "Repetidas" }) });
  await expect(table.getByRole("row")).toHaveCount(6);
  const previewed = page.getByRole("combobox", { name: t("loops.roundPreviewed") });
  await previewed.selectOption({ label: "2 · Bogotá" });
  await expect(table.getByRole("row")).toHaveCount(3);
  await expectAccessible(page, "the preview of a loop");
  await shot(page, "loop-preview");
  await previewed.selectOption({ label: "3 · Medellín" });
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(results.getByText(t("loops.warnedIn", {
    count: 1, name: "Al menos dos", values: "Medellín", text: t("loops.someWouldStop"),
  }))).toBeVisible();
  await shot(page, "loop-preview-warned");

  // the dictionary of the loop is the one that replaces
  await box(page, "k").click(TITLE);
  await panel.getByRole("button", { name: t("pipeline.takeValueOf", { name: "mapping" }) }).click();
  const dialog = page.getByRole("dialog", { name: t("pipeline.valueOf", { name: "mapping" }) });
  await expect(dialog.getByRole("combobox", { name: t("pipeline.valueStep") }).locator("option:checked"))
    .toHaveText(t("loops.inside", { loop: "Cada ciudad", name: "topes" }));
  await expectAccessible(page, "a dictionary for a node");
  await shot(page, "loop-dictionary");
  await dialog.getByRole("button", { name: t("common.save") }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await node("k")).bindings).toEqual({ mapping: { node: "f", port: "out:c" } });

  // it stops in the first round that fails
  const run = page.getByRole("button", { name: t("pipeline.run"), exact: true });
  await run.click();
  await expect(box(page, "f")).toContainText(t("pipeline.state_failed"));
  await expect(box(page, "x")).not.toContainText(rows(12));
  await box(page, "f").click(TITLE);
  await expect(results.getByRole("alert")).toContainText(t("loops.failedAt", {
    number: 3, total: 7, value: "Medellín",
    message: t("loops.failedIn", { name: "Al menos dos", message: t("rules.stopped", { names: "dos ventas" }) }),
  }));
  await expectAccessible(page, "a loop that stopped");
  await shot(page, "loop-stopped");
  await results.getByRole("button", { name: t("loops.lookInside") }).click();
  await expect(page.getByRole("combobox", { name: t("loops.roundSeen") }).locator("option:checked")).toHaveText("3 · Medellín");
  await expect(panel.getByRole("heading", { name: "Al menos dos" })).toBeVisible();
  await page.getByRole("navigation", { name: t("loops.path") }).getByRole("button", { name: "Por ciudad" }).click();

  // or goes on with the others
  await box(page, "f").click(TITLE);
  await panel.getByRole("combobox", { name: t("loops.onError") }).selectOption("continue");
  await expect.poll(async () => (await node("f")).config.on_round_error).toBe("continue");
  await run.click();
  await expect(box(page, "r")).toContainText(rows(7));
  await expect(box(page, "x")).toContainText(rows(12));
  await expect(box(page, "f")).toContainText(t("loops.partCount", { count: 7, done: 2, total: 7 }));
  await results.getByRole("tab", { name: t("pipeline.tab_preview") }).click();
  await results.getByRole("combobox", { name: t("loops.outputShown"), exact: true }).selectOption({ label: "topes" });
  const gathered = results.getByRole("region", { name: t("loops.valuesOf", { name: "topes" }) });
  await expect(gathered).toContainText("220");
  await expect(gathered).toContainText("Bogotá");
  await expect(gathered).not.toContainText("Medellín");
  await expectAccessible(page, "the values gathered");
  await shot(page, "loop-gathered");
  await results.getByRole("tab", { name: t("pipeline.tab_rounds") }).click();
  await expect(results.getByRole("status").filter({ hasText: t("loops.roundsFailed", { count: 5 }) })).toBeVisible();
  await expectAccessible(page, "the rounds that failed");
  await shot(page, "loop-rounds-failed");
});

test("a loop over a list of values, and over tables with another one that is the same in all", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Valores ${test.info().project.name}`);
  const { node, body } = await open(page, api, {
    nodes: [
      { id: "s", kind: "source", config: { source: "ventas" } },
      { id: "d", kind: "operation", label: "Sin repetir", config: { operation: "drop_duplicates", kwargs: {} } },
      {
        id: "f", kind: "for_each", label: "Según el mínimo",
        config: {
          over: { kind: "groups", column: "ciudad", type: "string" }, variable: "minimo",
          body: {
            nodes: [
              { id: "rows", kind: "loop_input", config: {} },
              {
                id: "k", kind: "operation", label: "Desde el mínimo", config: { operation: "filter_rows", kwargs: { where: "monto >= minimo" } },
                bindings: { minimo: { parameter: "minimo" } },
              },
              { id: "o", kind: "output", config: { name: "Montos" } },
            ],
            edges: [wire("rows", "dataset", "k"), wire("k", "result", "o")],
          },
        },
      },
      { id: "x", kind: "output", config: { name: "montos" } },
    ],
    edges: [wire("s", "dataset", "d"), wire("d", "result", "f"), wire("f", "out:o", "x")],
  }, { s: { x: 0, y: 0 }, d: { x: 0, y: 110 }, f: { x: 0, y: 230 }, x: { x: 0, y: 420 } }, {
    f: { rows: { x: 0, y: 0 }, k: { x: 0, y: 120 }, o: { x: 0, y: 260 } },
  });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const bar = page.getByRole("region", { name: t("pipeline.palette") });
  const rows = (count: number) => t("pipeline.rowCount", { count, total: number(t, count) });
  const path = page.getByRole("navigation", { name: t("loops.path") });
  const run = page.getByRole("button", { name: t("pipeline.run"), exact: true });
  await expect(box(page, "f")).toBeVisible();
  await hideResults(page, t);

  // a round for each value written
  await box(page, "f").click(TITLE);
  await panel.getByRole("radio", { name: t("loops.over_values") }).click();
  await expect(box(page, "f")).toContainText(t("loops.eachValue", { count: 0 }));
  await panel.getByRole("combobox", { name: t("loops.type") }).selectOption("integer");
  const written = panel.getByRole("textbox", { name: t("loops.values"), exact: true });
  await written.fill("50\n100\nmuchos");
  await written.blur();
  await expect(panel.getByRole("alert")).toContainText("muchos");
  await expectAccessible(page, "a value that is not of its type");
  await written.fill("50\n100\n200");
  await written.blur();
  await expect.poll(async () => (await node("f")).config.over).toEqual({ kind: "values", type: "integer", values: [50, 100, 200] });

  // and a column for each round
  await box(page, "f").dblclick(TITLE);
  await expect(path).toBeVisible();
  await box(page, "o").click(TITLE);
  await panel.getByRole("combobox", { name: t("loops.shape") }).selectOption("columns");
  await expect(panel.getByRole("checkbox", { name: "cliente" })).toBeVisible();
  await panel.getByRole("combobox", { name: t("loops.valueColumn") }).selectOption("monto");
  await panel.getByRole("checkbox", { name: "cliente" }).click();
  await expect.poll(async () => (await body("f")).nodes.at(-1)!.config).toEqual({ name: "Montos", shape: "columns", value: "monto", keys: ["cliente"] });
  await expectAccessible(page, "a column for each round");
  await shot(page, "loop-columns");
  await path.getByRole("button", { name: "Por ciudad" }).click();
  await run.click();
  await expect(box(page, "x")).toContainText(rows(10));
  await box(page, "x").click(TITLE);
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  const table = results.getByRole("region", { name: t("pipeline.rowsOf", { name: "montos" }) });
  for (const name of [/^cliente/, /^50/, /^100/, /^200/]) await expect(table.getByRole("columnheader", { name })).toBeVisible();
  await shot(page, "loop-columns-results");
  await results.getByRole("button", { name: t("pipeline.hideResults") }).click();

  // over the tables connected, with another one that every round gets
  await box(page, "f").click(TITLE);
  await panel.getByRole("radio", { name: t("loops.over_tables") }).click();
  await expect(box(page, "f")).toContainText(t("loops.eachTable"));
  const more = panel.getByRole("combobox", { name: t("pipeline.addInput") });
  await more.selectOption({ label: "ventas" });
  await panel.getByRole("button", { name: t("loops.addTable") }).click();
  const fixed = t("loops.newTable");
  await panel.getByRole("combobox", { name: t("pipeline.inputFrom", { port: fixed }) }).selectOption({ label: "Sin repetir" });
  await expect(panel.getByRole("textbox", { name: t("loops.roundNameOf", { name: "Sin repetir" }) })).toHaveValue("Sin repetir");
  const second = panel.getByRole("textbox", { name: t("loops.roundNameOf", { name: "ventas" }) });
  await second.fill("todas");
  await second.press("Enter");
  await expect.poll(async () => (await node("f")).config.tables).toEqual([fixed]);
  await expect.poll(async () => (await node("f")).config.over).toMatchObject({ kind: "tables" });
  await expectAccessible(page, "a loop over tables");
  await shot(page, "loop-tables");
  await box(page, "f").dblclick(TITLE);
  await bar.getByRole("button", { name: t("pipeline.groupSources"), exact: true }).click();
  await expectAccessible(page, "what a loop gets");
  await shot(page, "loop-sources");
  await bar.getByRole("button", { name: t("loops.tableNamed", { name: fixed }) }).click();
  await expect.poll(async () => (await body("f")).nodes.at(-1)!).toMatchObject({ kind: "loop_input", config: { input: `table:${fixed}` } });
});
