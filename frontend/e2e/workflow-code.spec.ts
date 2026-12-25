import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test, type Api } from "./fixtures";
import { dataFile, workspace } from "./steps";
import { pattern, type Texts } from "./texts";

interface Workflow {
  id: string;
  revision: string;
  document: { definition: Record<string, unknown>; presentation: Record<string, unknown>; execution: Record<string, unknown> };
}

const wire = (from: string, port: string, to: string, into = "input") =>
  ({ id: `${from}-${to}-${into}`, from: { node: from, port }, to: { node: to, port: into } });
const operation = (id: string, label: string, name: string, kwargs: Record<string, unknown> = {}) =>
  ({ id, kind: "operation", label, config: { operation: name, kwargs } });
const box = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const TITLE = { position: { x: 24, y: 14 } };
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
};

/** Two branches of the twelve sales, one of them with a loop, and their two results. */
const DEFINITION = {
  nodes: [
    { id: "s", kind: "source", config: { source: "ventas" } },
    operation("u", "Sin repetir", "drop_duplicates"),
    operation("g", "Grandes", "filter_rows", { where: "monto > 100" }),
    {
      id: "l", kind: "for_each", label: "Cada ciudad",
      config: {
        over: { kind: "groups", column: "ciudad", type: "string" }, variable: "ciudad",
        body: {
          nodes: [
            { id: "rows", kind: "loop_input", config: {} },
            operation("top", "La mayor", "sort_rows", { by: ["monto"], descending: true }),
            { id: "out", kind: "output", config: { name: "Ordenadas" } },
          ],
          edges: [wire("rows", "dataset", "top"), wire("top", "result", "out")],
        },
      },
    },
    { id: "a", kind: "output", config: { name: "ciudades" } },
    { id: "b", kind: "output", config: { name: "mas de cien" } },
  ],
  edges: [wire("s", "dataset", "u"), wire("s", "dataset", "g"), wire("u", "result", "l"), wire("l", "out:out", "a"), wire("g", "result", "b")],
};
const POSITIONS = {
  s: { x: 160, y: 0 }, u: { x: 0, y: 130 }, g: { x: 320, y: 130 }, l: { x: 0, y: 260 }, b: { x: 320, y: 260 }, a: { x: 0, y: 420 },
};
const INSIDE = { l: { positions: { rows: { x: 0, y: 0 }, top: { x: 0, y: 120 }, out: { x: 0, y: 240 } } } };

/** A project with that workflow, in the module asked for. */
async function open(page: Page, api: Api, module: "pipeline-builder" | "code") {
  await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Ventas" });
  const { document } = workflow;
  document.definition = { ...document.definition, ...DEFINITION };
  document.presentation = { positions: POSITIONS, inside: INSIDE };
  document.execution = { ...document.execution, mode: "manual" };
  await api("PUT", `/workflows/${workflow.id}`, { document, revision: workflow.revision });
  await page.goto(`/m/${module}`);
  const preferences = async () => (await api<{ document: { export_preferences: unknown } }>("GET", `/workflows/${workflow.id}`)).document.export_preferences;
  return { preferences };
}

/** The code on screen, as Copy puts it in the clipboard: the editor draws only the lines in view. */
async function codeIn(page: Page, area: Locator, t: Texts): Promise<string> {
  await area.getByRole("button", { name: t("code.copy"), exact: true }).click();
  return (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n"); // Windows writes its own ends of line
}

test("the code beside the results: a step, a part, the whole workflow and the order of its steps", async ({ page, context, t, api, server }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await newProject(page, api, server, `Código del workflow ${test.info().project.name}`);
  const { preferences } = await open(page, api, "pipeline-builder");
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const lines = results.getByTestId("step-lines");
  const notices = results.getByRole("list", { name: t("code.notices") });
  const read = () => codeIn(page, results, t);
  await expect(box(page, "g")).toBeVisible();

  // it needs no run: the whole script first
  await results.getByRole("tab", { name: t("pipeline.tab_code") }).click();
  const shown = results.getByRole("combobox", { name: t("flowCode.shown") });
  await expect(shown.locator("option:checked")).toHaveText(t("flowCode.shown_all"));
  await expect.poll(read).toContain("for ciudad, ciudad_rows in");
  await expect(results.getByText(t("code.copied"))).toBeVisible();
  await expect(results.locator(".cm-content")).toBeVisible(); // the editor loads the first time: plain text until then
  await expectAccessible(page, "the code of a workflow");
  await shot(page, "whole");

  // a step alone, and with what it needs
  await box(page, "g").click(TITLE);
  await expect(shown.locator("option:checked")).toHaveText(t("flowCode.shown_step", { name: "Grandes" }));
  await expect.poll(read).toMatch(/^# Grandes: filter_rows\ngrandes = .*monto > 100.*$/);
  await expect(results.getByRole("button", { name: t("code.saveScript") })).toBeDisabled();
  await expectAccessible(page, "the code of a step");
  await shot(page, "step");
  await shown.selectOption("until");
  await expect(lines).toHaveText(pattern(t, "flowCode.stepLines", ["first", "last"], { name: "Grandes" }));
  const part = await read();
  expect(part).toContain("ventas = ");
  expect(part).toContain("monto > 100");
  expect(part).not.toContain("drop_duplicates");
  await shot(page, "until");

  // what a language does not have
  await results.getByRole("combobox", { name: t("code.language") }).selectOption("tsql");
  await expect.poll(read).toContain("INTO #grandes");
  await shown.selectOption("all");
  await expect(notices).toContainText(t("flowCode.problem", {
    name: "Cada ciudad", language: "SQL Server (T-SQL)", reason: t("flowCode.reason_loop"),
  }));
  await expect.poll(read).toContain("THROW 50001");
  await expectAccessible(page, "a script that stops");
  await shot(page, "tsql");
  await results.getByRole("combobox", { name: t("code.language") }).selectOption("pandas");
  await expect.poll(read).toContain("import pandas");

  // the order: chosen where several could go, and by hand with the buttons, the keyboard and the mouse
  await results.getByRole("button", { name: t("flowCode.order") }).click();
  const order = page.getByRole("dialog", { name: t("flowCode.orderTitle") });
  const steps = order.getByRole("list", { name: t("flowCode.orderList") }).getByRole("listitem");
  const use = order.getByRole("button", { name: t("flowCode.useOrder") });
  await expect(steps).toHaveText([/ventas/, /Grandes/, /mas de cien/, /Sin repetir/, /Cada ciudad/, /ciudades/]);
  await expect(use).toBeDisabled();
  await expectAccessible(page, "the automatic order");
  await order.getByRole("radio", { name: t("flowCode.order_assisted") }).check();
  await order.getByRole("combobox", { name: t("flowCode.choiceAt", { n: 2 }) }).selectOption({ label: "Sin repetir" });
  await expect(order.getByRole("combobox", { name: t("flowCode.choiceAt", { n: 2 }) }).locator("option:checked")).toHaveText("Sin repetir");
  await expectAccessible(page, "the assisted order");
  await shot(page, "order-assisted");
  await use.click();
  await expect(order).toBeHidden();
  await expect.poll(preferences).toMatchObject({ order_mode: "assisted" });
  await expect.poll(async () => {
    const code = await read();
    return code.indexOf("# Sin repetir:") < code.indexOf("# Grandes:");
  }).toBe(true);

  await results.getByRole("button", { name: t("flowCode.order") }).click();
  await order.getByRole("radio", { name: t("flowCode.order_manual") }).check();
  await expect(steps.nth(1)).toContainText("Sin repetir");
  await order.getByRole("button", { name: t("pipeline.moveUp", { name: "Sin repetir" }), exact: true }).click();
  await expect(order.getByRole("status").filter({ hasText: t("flowCode.needsIt", { name: "Sin repetir", other: "ventas" }) })).toBeVisible();
  const grip = (n: number, name: string) => order.getByRole("button", { name: t("flowCode.moveStep", { n, name }) });
  const place = async (name: string) => (await steps.allTextContents()).findIndex((text) => text.includes(name)) + 1;
  const at = await place("Grandes");
  await grip(at, "Grandes").focus();
  await page.keyboard.press("Space");
  await expect(page.getByText(t("steps.dnd.picked", { title: "Grandes", n: at }))).toBeAttached();
  await expect(async () => { // the list is measured once it is picked up: an arrow in those milliseconds says nothing
    await page.keyboard.press("ArrowUp");
    await expect(page.getByText(t("steps.dnd.over", { title: "Grandes", n: 2 }))).toBeAttached({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press("Space");
  await expect.poll(() => place("Grandes")).toBe(2);
  await expectAccessible(page, "the order by hand");
  await shot(page, "order-manual");
  // to the top with the mouse: it stops after what it needs
  const from = (await grip(await place("Sin repetir"), "Sin repetir").boundingBox())!;
  const to = (await grip(1, "ventas").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => place("Sin repetir")).toBe(2);
  await expect(order.getByRole("status").filter({ hasText: t("flowCode.needsIt", { name: "Sin repetir", other: "ventas" }) })).toBeVisible();
  const ids = { ventas: "s", "Sin repetir": "u", Grandes: "g", "Cada ciudad": "l", ciudades: "a", "mas de cien": "b" };
  const places = await Promise.all(Object.entries(ids).map(async ([name, id]) => [await place(name), id] as const));
  await expect(async () => { // for 50 ms after a drop dnd-kit ignores the clicks, so that the drop is not one
    if (await use.isVisible()) await use.click({ timeout: 1000 });
    await expect(order).toBeHidden({ timeout: 1000 });
  }).toPass();
  await expect.poll(preferences).toEqual({
    order_mode: "manual", preferred_order: places.sort(([one], [other]) => one - other).map(([, id]) => id),
  });

  // inside a loop, the lines of its steps
  await box(page, "l").getByRole("button", { name: t("loops.openNamed", { name: "Cada ciudad" }) }).click();
  await box(page, "top").click(TITLE);
  await shown.selectOption("step");
  await expect.poll(read).toContain("ciudad_rows.sort_values(");
  await shown.selectOption("until");
  await expect(lines).toHaveText(pattern(t, "flowCode.stepLines", ["first", "last"], { name: "La mayor" }));
  await expectAccessible(page, "the code inside a loop");
  await shot(page, "loop");
});

test("a workflow in the Code module: edited, saved as a script that runs, and exported as a notebook", async ({ page, context, t, api, server }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const project = await newProject(page, api, server, `Workflow en Código ${test.info().project.name}`, "code");
  await open(page, api, "code");
  const main = page.getByRole("tabpanel");
  const read = () => codeIn(page, main, t);
  await page.getByRole("combobox", { name: t("modules.code.origin") }).selectOption({ label: "Ventas" });
  await page.getByRole("combobox", { name: t("code.language") }).selectOption("pandas");
  await expect.poll(read).toContain("import pandas");
  const steps = page.getByRole("navigation", { name: t("modules.code.steps") });
  await expect(steps.getByRole("button")).toHaveText([/ventas/, /Grandes/, /mas de cien/, /Sin repetir/, /Cada ciudad/, /La mayor/, /Ordenadas/, /ciudades/]);
  await steps.getByRole("button", { name: "La mayor" }).click();
  await expect(main.getByTestId("step-lines")).toHaveText(pattern(t, "flowCode.stepLines", ["first", "last"], { name: "La mayor" }));
  await expectAccessible(page, "a workflow in the Code module");
  await shot(page, "module");

  // a part of it, with a line of one's own, is a script of the project
  await main.getByRole("combobox", { name: t("flowCode.shown") }).selectOption({ label: "mas de cien" });
  await expect(steps.getByRole("button")).toHaveText([/ventas/, /Grandes/, /mas de cien/]);
  await expect.poll(read).not.toContain("drop_duplicates(ventas");
  await main.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("print('Filas:', len(mas_de_cien))");
  await expect(main.getByText(t("code.edited"))).toBeVisible();
  await main.getByRole("button", { name: t("code.saveScript") }).click();
  const save = page.getByRole("dialog", { name: t("code.saveTitle") });
  await expect(save.getByRole("textbox", { name: t("code.name") })).toHaveValue("mas de cien");
  await save.getByRole("textbox", { name: t("code.name") }).fill("grandes");
  await save.getByRole("button", { name: t("code.save"), exact: true }).click();
  await expect(save.getByRole("status")).toHaveText(t("code.saved"));
  await save.getByRole("button", { name: t("common.close") }).first().click();

  // the notebook is of the workflow, not of what was edited
  await main.getByRole("button", { name: t("code.exportNotebook") }).click();
  const notebook = page.getByRole("dialog", { name: t("code.notebookTitle") });
  await notebook.getByRole("textbox", { name: t("code.name") }).fill("grandes");
  await expectAccessible(page, "the notebook of a workflow");
  await notebook.getByRole("button", { name: t("code.export"), exact: true }).click();
  await expect(notebook.getByRole("status")).toHaveText(t("code.notebookSaved"));
  await notebook.getByRole("button", { name: t("common.close") }).first().click();
  const { cells } = JSON.parse(readFileSync(join(project, "scripts", "grandes.ipynb"), "utf8")) as { cells: { cell_type: string; source: string[] }[] };
  const texts = cells.map((cell) => cell.source.join(""));
  expect(texts).toContain("## `Grandes`: filter_rows");
  expect(texts.join("\n")).not.toContain("Filas:");

  await workspace(page, t).getByRole("button", { name: t("code.openScript", { name: "grandes.py" }) }).click();
  await page.getByRole("button", { name: t("runs.run"), exact: true }).click();
  const trust = page.getByRole("dialog", { name: t("runs.trustTitle", { name: "grandes" }) });
  await trust.getByRole("checkbox", { name: t("runs.trustCheck") }).check();
  await trust.getByRole("button", { name: t("runs.run"), exact: true }).click();
  await expect(page.getByText(pattern(t, "runs.status_succeeded", ["elapsed"]))).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("log", { name: t("runs.outputOf", { name: "grandes" }) })).toContainText("Filas: 7"); // one is repeated
  await shot(page, "script");

  // back to the workflow, at the step that was shown
  await page.getByRole("tab", { name: t("modules.code.generatedTab", { dataset: "Ventas" }) }).click();
  await main.getByRole("button", { name: t("links.openWorkflow") }).click();
  await expect(box(page, "b")).toHaveClass(/selected/);
});
