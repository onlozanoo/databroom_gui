import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { chooseFile, hideResults, importIt, openModule } from "./steps";
import { number } from "./texts";

const LOANS = ["loan_id,balance", ...Array.from({ length: 30 }, (_, index) => `${index + 1},${(index + 1) * 10}`)].join("\n");

/**
 * The lowest balance is a parameter: of the workflow first, of one run then, and of this computer in the end. The highest
 * one comes out of the table itself.
 */
test("a workflow takes its values from parameters and from other steps", async ({ page, t, api, server, operation }) => {
  test.setTimeout(150_000);
  const data = join(server.dir, "data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "Loans.csv"), LOANS);
  await newProject(page, api, server, `Parametros ${test.info().project.name}`);
  await importIt(page, t, await chooseFile(page, t, "Loans.csv", data), "Loans");
  await api("PUT", "/settings/parameters", { parameters: [] });

  // Loans -> filter -> "large", and the highest balance of Loans
  const made = (await api("POST", "/workflows", { name: "Parametros" })).workflow;
  made.document.definition.nodes = [
    { id: "loans", kind: "source", config: { source: "Loans" } },
    {
      id: "filter", kind: "operation",
      config: { operation: "filter_rows", kwargs: { where: "balance > low and balance < top" } },
    },
    { id: "large", kind: "output", config: { name: "large" } },
    { id: "highest", kind: "value", config: { measure: "max", column: "balance", type: "integer" } },
  ];
  made.document.definition.edges = [
    { id: "a", from: { node: "loans", port: "dataset" }, to: { node: "filter", port: "input" } },
    { id: "b", from: { node: "filter", port: "result" }, to: { node: "large", port: "input" } },
    { id: "c", from: { node: "loans", port: "dataset" }, to: { node: "highest", port: "input" } },
  ];
  made.document.presentation = {
    ...made.document.presentation,
    positions: { loans: { x: 0, y: 0 }, highest: { x: 300, y: 140 }, filter: { x: 0, y: 300 }, large: { x: 0, y: 760 } },
  };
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

  // a parameter of the workflow
  await page.getByRole("button", { name: t("parameters.button", { total: 0 }), exact: true }).click();
  const parameters = page.getByRole("dialog", { name: t("parameters.title"), exact: true });
  const own = parameters.getByRole("region", { name: t("parameters.title_workflow") });
  await own.getByRole("button", { name: t("parameters.add_workflow"), exact: true }).click();
  const form = own.getByRole("form");
  await form.getByRole("textbox", { name: t("parameters.name"), exact: true }).fill("low");
  await form.getByRole("combobox", { name: t("parameters.type"), exact: true }).selectOption("integer");
  await form.getByRole("spinbutton", { name: t("parameters.value"), exact: true }).fill("100");
  await form.getByText(t("parameters.rules")).click();
  await form.getByRole("spinbutton", { name: t("parameters.min"), exact: true }).fill("0");
  await expectAccessible(page, "writing a parameter");
  await shots("parameter");
  await form.getByRole("button", { name: t("parameters.keep"), exact: true }).click();
  await expect(own.getByText(t("parameters.unused"))).toBeVisible();
  await expectAccessible(page, "the parameters of a workflow");
  await parameters.getByRole("button", { name: t("common.close"), exact: true }).last().click();

  // one name is the parameter, and the other one the value of a step
  await pick("filter", filter);
  await panel.getByRole("button", { name: t("pipeline.useParameterNamed", { name: "low" }) }).click();
  await expect(panel.getByRole("group", { name: t("pipeline.valueOf", { name: "low" }) })).toContainText("low = 100");
  await panel.getByRole("button", { name: t("pipeline.giveName") }).click();
  const giving = page.getByRole("dialog", { name: t("pipeline.giveNameTitle") });
  await giving.getByRole("combobox", { name: t("pipeline.nameInExpression"), exact: true }).selectOption("top");
  await giving.getByRole("combobox", { name: t("pipeline.valueFrom"), exact: true }).selectOption("node");
  await expectAccessible(page, "where a value comes from");
  await shots("source");
  await giving.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(giving).toBeHidden();
  await expect(node("filter")).toContainText("low ← low = 100");
  const link = page.locator('.react-flow__edge[data-id="value:filter:top"]');
  await expect(link).toBeAttached();
  await expect(link.locator("text")).toHaveText("top");
  const fill = (part: string) => link.locator(part).evaluate((element) => getComputedStyle(element).fill);
  expect(await fill("text")).not.toBe(await fill("rect"));
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();
  await shots("canvas");

  await run.click();
  await expect(node("large")).toContainText(rows(19)); // over 100 and under 300
  await expect(node("highest")).toContainText("300");
  await expectAccessible(page, "a workflow with values");

  // other values, only for one run
  await page.getByRole("button", { name: t("pipeline.runOptions") }).click();
  await page.getByRole("menuitem", { name: t("parameters.runItem") }).click();
  const asked = page.getByRole("dialog", { name: t("parameters.runTitle") });
  const low = asked.getByRole("spinbutton", { name: "low", exact: true });
  await expect(low).toHaveValue("100");
  await low.fill("-5");
  await asked.getByRole("button", { name: t("parameters.run"), exact: true }).click();
  await expect(asked.getByRole("alert")).toBeVisible(); // under its lowest
  await expectAccessible(page, "asking for the values of a run");
  await shots("other-values");
  await low.fill("250");
  await asked.getByRole("button", { name: t("parameters.run"), exact: true }).click();
  await expect(node("large")).toContainText(rows(4));
  await pick("large", "large");
  await results.getByRole("button", { name: t("pipeline.showResults") }).click();
  await expect(results.getByText(t("parameters.otherValues"))).toBeVisible();
  await results.getByRole("tab", { name: t("pipeline.tab_history") }).click();
  await expect(results.getByText(`low = 250 (${t("parameters.level_run")})`).first()).toBeVisible();
  await expectAccessible(page, "the history with parameters");
  await shots("history");
  await hideResults(page, t);

  // without a value of its own, it is that of this computer; without any, the run asks for it
  await page.getByRole("button", { name: t("parameters.button", { total: 1 }), exact: true }).click();
  await own.getByRole("button", { name: t("parameters.edit", { name: "low" }) }).click();
  await form.getByRole("combobox", { name: t("parameters.comes"), exact: true }).selectOption("outside");
  await form.getByRole("button", { name: t("parameters.keep"), exact: true }).click();
  await expect(own.getByText(t("parameters.without"))).toBeVisible();
  await parameters.getByRole("button", { name: t("common.close"), exact: true }).last().click();
  await expect(page.getByRole("button", { name: t("parameters.buttonLacking", { total: 1 }) })).toBeVisible();
  await run.click();
  await expect(asked).toBeVisible();
  await asked.getByRole("button", { name: t("common.cancel"), exact: true }).click();

  await page.getByRole("button", { name: t("parameters.buttonLacking", { total: 1 }) }).click();
  const computer = parameters.getByRole("region", { name: t("parameters.title_global") });
  await computer.getByRole("button", { name: t("parameters.add_global"), exact: true }).click();
  const outside = computer.getByRole("form");
  await outside.getByRole("textbox", { name: t("parameters.name"), exact: true }).fill("low");
  await outside.getByRole("combobox", { name: t("parameters.type"), exact: true }).selectOption("integer");
  await outside.getByRole("spinbutton", { name: t("parameters.value"), exact: true }).fill("200");
  await outside.getByRole("button", { name: t("parameters.keep"), exact: true }).click();
  await expect(own.getByText(`200 · ${t("parameters.level_global")}`)).toBeVisible();
  await expect(own.getByText(t("parameters.usedBy", { names: filter }))).toBeVisible();
  await shots("levels");
  await parameters.getByRole("button", { name: t("common.close"), exact: true }).last().click();
  await run.click();
  await expect(node("large")).toContainText(rows(9));

  // the file does not depend on this computer
  const folder = join(server.dir, "out");
  mkdirSync(folder, { recursive: true });
  const exported = await api("POST", `/workflows/${made.id}/export`, { folder, name: "copia", overwrite: true });
  expect(exported.inherited).toEqual(["low"]);
  const file = JSON.parse(readFileSync(exported.written, "utf-8"));
  expect(file.definition.parameters).toEqual([expect.objectContaining({ id: "low", type: "integer", default: 200 })]);

  // Settings has them also
  await page.goto("/settings");
  const section = page.getByRole("group", { name: t("parameters.title_global") });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText("200", { exact: true })).toBeVisible();
  await expectAccessible(page, "the parameters in Settings");
  await shots("settings");
  await section.getByRole("button", { name: t("parameters.remove", { name: "low" }) }).click();
  await expect.poll(async () => (await api("GET", "/settings/parameters")).parameters).toEqual([]);
});
