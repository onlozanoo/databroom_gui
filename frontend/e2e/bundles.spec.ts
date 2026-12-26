import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test, type Api } from "./fixtures";
import { expectRows, openModule, save } from "./steps";
import type { Texts } from "./texts";

const loans = (count: number) =>
  ["loan_id,balance", ...Array.from({ length: count }, (_, index) => `${index + 1},${(index + 1) * 10}`)].join("\n");

async function shots(page: Page, name: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
}

/** The folder of a dialog that browses the disk. */
async function goTo(dialog: Locator, t: Texts, folder: string) {
  await dialog.getByRole("textbox", { name: t("folders.path") }).fill(folder);
  await dialog.getByRole("button", { name: t("folders.go"), exact: true }).click();
}

/** Prestamos (30 rows) -> balance > low -> "large"; ``low`` is of the project, and Extra reads a file of its own. */
async function prepare(api: Api, data: string) {
  writeFileSync(join(data, "Prestamos.csv"), loans(30));
  await api("POST", "/datasets/import", { path: join(data, "Prestamos.csv") });
  await api("PATCH", "/project", { parameters: [{ id: "low", type: "integer", default: 100 }] });
  const made = (await api("POST", "/workflows", { name: "Grandes" })).workflow;
  const { document } = made;
  document.definition.parameters = [{ id: "low", type: "integer" }];
  document.definition.nodes = [
    { id: "loans", kind: "source", config: { source: "Prestamos" } },
    {
      id: "filter", kind: "operation", config: { operation: "filter_rows", kwargs: { where: "balance > low" } },
      bindings: { low: { parameter: "low" } },
    },
    { id: "large", kind: "output", config: { name: "large" } },
  ];
  document.definition.edges = [
    { id: "a", from: { node: "loans", port: "dataset" }, to: { node: "filter", port: "input" } },
    { id: "b", from: { node: "filter", port: "result" }, to: { node: "large", port: "input" } },
  ];
  document.execution = { ...document.execution, mode: "manual" };
  return (await api("PUT", `/workflows/${made.id}`, { document, revision: made.revision })).workflow;
}

test("a workflow goes to another project in one file, with its data or without it", async ({ page, t, api, server }) => {
  const name = test.info().project.name;
  const data = join(server.dir, `bundles-${name}`);
  const out = join(data, "out");
  mkdirSync(out, { recursive: true });
  await newProject(page, api, server, `Origen de paquetes ${name}`, "pipeline-builder");
  await prepare(api, data);
  await page.reload();
  const exporting = page.getByRole("dialog", { name: t("pipeline.exportTitle") });
  const write = async (file: string, withData: boolean) => {
    await page.getByRole("button", { name: t("pipeline.export"), exact: true }).click();
    await exporting.getByRole("radio", { name: t("bundles.format_bundle") }).check();
    const box = exporting.getByRole("checkbox", { name: t("bundles.data") });
    await expect(box).not.toBeChecked();
    if (withData) await box.check();
    await expect(exporting.getByRole("checkbox", { name: /^low = 100/ })).toBeChecked();
    await exporting.getByRole("textbox", { name: t("bundles.fileName") }).fill(file);
    await goTo(exporting, t, out);
    if (withData) await expectAccessible(page, "the dialog that exports a workflow");
    if (withData) await shots(page, "export-workflow");
    await exporting.getByRole("button", { name: t("bundles.export"), exact: true }).click();
    await expect(exporting.getByRole("status")).toBeVisible();
    expect(existsSync(join(out, `${file}.broomflow`))).toBe(true);
  };
  await write("con datos", true);
  await exporting.getByRole("button", { name: t("common.close") }).last().click();
  await write("sin datos", false);
  await expect(exporting).toContainText(t("bundles.requires_data", { name: "Prestamos" }));
  await expectAccessible(page, "a workflow that was exported");
  await shots(page, "exported-workflow");
  await exporting.getByRole("button", { name: t("common.close") }).last().click();

  // to another project, when the file of the first one is not there any more
  renameSync(join(data, "Prestamos.csv"), join(data, "Movidos.csv"));
  await newProject(page, api, server, `Destino ${name}`, "pipeline-builder");
  const open = async (file: string) => {
    await page.getByRole("button", { name: t("pipeline.import"), exact: true }).first().click();
    const files = page.getByRole("dialog", { name: t("pipeline.importTitle") });
    await goTo(files, t, out);
    await files.getByRole("button", { name: `${file}.broomflow` }).dblclick();
    const dialog = page.getByRole("dialog", { name: t("bundles.importOf", { name: "Grandes" }) });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  const run = async () => {
    const { manifest } = await api("GET", "/project");
    const { id } = manifest.workflows.at(-1);
    const { revision } = await api("GET", `/workflows/${id}`);
    const result = await api("POST", `/workflows/${id}/run`, { revision });
    return result.nodes.map((node: { status: string; rows: number | null }) => [node.status, node.rows]);
  };
  const all = [["success", 30], ["success", 20], ["success", 20]];
  const whole = await open("con datos");
  await expect(whole.getByRole("combobox", { name: "Prestamos" }).locator("option:checked"))
    .toContainText("Prestamos.csv");
  await expect(whole).toContainText(t("bundles.nodes", { count: 3 }));
  await whole.getByRole("button", { name: t("pipeline.importAction"), exact: true }).click();
  await expect(whole).toBeHidden();
  expect(await run()).toEqual(all);

  // without its data, the file is chosen before it is imported
  const alone = await open("sin datos");
  await expect(alone).toContainText(t("bundles.waits"));
  await alone.getByRole("button", { name: `${t("bundles.chooseFile")} Prestamos` }).click();
  const files = page.getByRole("dialog", { name: t("bundles.chooseFor", { name: "Prestamos" }) });
  await goTo(files, t, data);
  await expectAccessible(page, "choosing the file of a source");
  await files.getByRole("button", { name: "Movidos.csv" }).dblclick();
  await expect(alone.getByRole("combobox", { name: "Prestamos" }).locator("option:checked"))
    .toHaveText(t("bundles.otherFile", { file: "Movidos.csv" }));
  await expectAccessible(page, "what a workflow brings");
  await shots(page, "import-workflow");
  await alone.getByRole("button", { name: t("pipeline.importAction"), exact: true }).click();
  await expect(alone).toBeHidden();
  expect(await run()).toEqual(all);

  // the source says which file it reads, and it can be another one
  await page.locator('.react-flow__node[data-id="loans"]').click({ position: { x: 20, y: 8 } });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  await expect(panel).toContainText("Movidos.csv");
  await expectAccessible(page, "a source with a file of its own");
  await shots(page, "own-file");
  writeFileSync(join(data, "Pocos.csv"), loans(12));
  await panel.getByRole("button", { name: t("bundles.chooseAnother") }).click();
  const other = page.getByRole("dialog", { name: /Prestamos/ });
  await goTo(other, t, data);
  await other.getByRole("button", { name: "Pocos.csv" }).dblclick();
  await expect(panel).toContainText("Pocos.csv");
  await expect.poll(run).toEqual([["success", 12], ["success", 2], ["success", 2]]);
});

test("a project goes in one file and becomes another one", async ({ page, t, api, server }) => {
  const name = test.info().project.name;
  const data = join(server.dir, `project-${name}`);
  const out = join(data, "out");
  mkdirSync(out, { recursive: true });
  await newProject(page, api, server, `Completo ${name}`);
  await prepare(api, data);
  await api("POST", "/project/save");
  await page.goto("/");

  // with its data
  await page.getByRole("button", { name: t("home.exportProject"), exact: true }).click();
  const exporting = page.getByRole("dialog", { name: t("bundles.exportProject") });
  await expect(exporting).toContainText(t("bundles.part_workflow", { count: 1 }));
  await exporting.getByRole("checkbox", { name: t("bundles.data") }).check();
  await goTo(exporting, t, out);
  await expectAccessible(page, "the dialog that exports a project");
  await shots(page, "export-project");
  await exporting.getByRole("button", { name: t("bundles.export"), exact: true }).click();
  await expect(exporting.getByRole("status")).toBeVisible();
  await exporting.getByRole("button", { name: t("common.close") }).last().click();

  // without it
  await page.getByRole("button", { name: t("home.exportProject"), exact: true }).click();
  await exporting.getByRole("textbox", { name: t("bundles.fileName") }).fill("vacio");
  await goTo(exporting, t, out);
  await exporting.getByRole("button", { name: t("bundles.export"), exact: true }).click();
  await expect(exporting).toContainText(t("bundles.requires_data", { name: "Prestamos" }));
  await exporting.getByRole("button", { name: t("common.close") }).last().click();

  rmSync(join(data, "Prestamos.csv"));
  const open = async (file: string) => {
    await page.goto("/");
    await page.getByRole("button", { name: t("home.importProject"), exact: true }).click();
    const files = page.getByRole("dialog", { name: t("bundles.importProject") });
    await goTo(files, t, out);
    await files.getByRole("button", { name: `${file}.broomflow` }).click();
    await files.getByRole("button", { name: t("bundles.next") }).click();
    return page.getByRole("dialog", { name: t("bundles.importOf", { name: `Completo ${name}` }) });
  };
  const create = async (dialog: Locator, project: string) => {
    await dialog.getByRole("textbox", { name: t("dialogs.projectName") }).fill(project);
    await dialog.getByRole("button", { name: t("bundles.createProject") }).click();
    const picker = page.getByRole("dialog", { name: t("modulePicker.title") });
    await expect(picker).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/m/data-cleaning");
  };
  await create(await open(`Completo ${name}`), `Recibido ${name}`);
  await expectRows(page, t, 30);

  // the one without data says what is missing; it can be chosen later, where the table should be
  const empty = await open("vacio");
  await expect(empty).toContainText(t("bundles.notHere", { file: "Prestamos.csv" }));
  await expectAccessible(page, "what a project brings");
  await shots(page, "import-project");
  await create(empty, `Vacio ${name}`);
  const alert = page.getByRole("alert").filter({ hasText: t("errors.source_missing") });
  await expect(alert).toBeVisible();
  await expectAccessible(page, "a dataset whose file is not there");
  await shots(page, "source-missing");
  writeFileSync(join(data, "Otros.csv"), loans(8));
  await alert.getByRole("button", { name: t("bundles.chooseFile") }).click();
  const files = page.getByRole("dialog", { name: t("bundles.chooseFor", { name: "Prestamos" }) });
  await goTo(files, t, data);
  await files.getByRole("button", { name: "Otros.csv" }).click();
  await files.getByRole("button", { name: t("bundles.useFile") }).click();
  await expect(files).toBeHidden();
  await expectRows(page, t, 8);
  await save(page, t);
  await openModule(page, t, "pipelineBuilder");
  await expect(page.locator('.react-flow__node[data-id="filter"]')).toBeVisible();
});
