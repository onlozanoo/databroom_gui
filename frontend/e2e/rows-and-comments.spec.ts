import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { applyStep, expectRows, importFile, openModule, openOperation, save, step, undo, redo, workspace } from "./steps";
import type { Texts } from "./texts";

interface Step {
  id: string;
  function: string;
  kwargs: Record<string, unknown>;
  comment?: string;
}
interface State {
  manifest: { datasets: { id: string; steps: Step[] }[] };
}

const NOTE = "**Registros de prueba** del ERP\n\n- los pidió *ventas*\n- ver [la nota](https://example.com)";

async function stepMenu(page: Page, button: Locator, item: string): Promise<void> {
  await button.click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

const rowNumber = (page: Page, n: number) => page.getByRole("grid").getByRole("rowheader", { name: String(n), exact: true });
const clients = (page: Page) => page.getByRole("grid").locator('td[data-col="0"]');

/** Checks that the table has the rows of these clients, in order. */
async function expectClients(page: Page, t: Texts, names: string[]): Promise<void> {
  await expectRows(page, t, names.length);
  await expect(clients(page)).toHaveText(names);
}

test("rows removed by hand and a described step: table, code, notebook, and the project opened again", async ({
  page, t, api, server, operation,
}) => {
  const name = `Filas ${test.info().project.name}`;
  const project = await newProject(page, api, server, name);
  const steps = async () => (await api<State>("GET", "/project")).manifest.datasets[0].steps;
  const [sort, remove] = [await operation("sort_rows"), await operation("remove_rows")];
  await importFile(page, t, "ventas.csv");
  await expectRows(page, t, 12);
  const dialog = await openOperation(page, t, "clean", sort);
  await dialog.getByRole("button", { name: /monto/ }).or(dialog.getByRole("checkbox", { name: /monto/ })).first().click();
  await applyStep(page, t, dialog, 1, sort);
  // Pedro 40, Lucía 60, Elena 75, Luis 80, Juan 95, Ana, Ana, Nora 130, Diego 180, Raúl 220, Marta 250, Sofía 310
  await expect(clients(page).first()).toHaveText("Pedro");

  // rows 2, 5 and 6 with Ctrl, then the menu
  await rowNumber(page, 2).click();
  await rowNumber(page, 5).click({ modifiers: ["Control"] });
  await rowNumber(page, 6).click({ modifiers: ["Control"] });
  await expect(page.getByText(t("table.selectionRows", { count: 3, value: 3 }))).toBeVisible();
  await rowNumber(page, 5).click({ button: "right" });
  const menu = page.getByRole("menu", { name: t("table.menu.label") });
  await expect(menu).toBeVisible();
  await expectAccessible(page, "rows that are not together and their menu");
  await menu.getByRole("menuitem", { name: t("table.menu.removeRows", { count: 3, value: 3 }) }).click();
  await expectClients(page, t, ["Pedro", "Elena", "Luis", "Ana", "Nora", "Diego", "Raúl", "Marta", "Sofía"]);
  await expect(step(page, t, 2, remove)).toBeVisible();

  // a group with Shift and the keyboard: the same step, with the positions of the data before it
  await rowNumber(page, 8).click();
  await rowNumber(page, 9).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+Delete");
  await expectClients(page, t, ["Pedro", "Elena", "Luis", "Ana", "Nora", "Diego", "Raúl"]);
  await expect(page.getByText(t("table.removed", { count: 2, value: 2 }))).toBeVisible();
  await expect(workspace(page, t).getByText(t("steps.removeRows", { count: 5, value: 5, rows: "2, 5–6, 11–12" }))).toBeVisible();
  expect((await steps()).map((item) => [item.function, item.kwargs.rows])).toEqual([
    ["sort_rows", undefined], ["remove_rows", [1, [4, 5], [10, 11]]],
  ]);
  await undo(page, t);
  await expectRows(page, t, 9);
  await redo(page, t);
  await expectRows(page, t, 7);

  // its description, written and seen with its format
  await stepMenu(page, step(page, t, 2, remove), t("steps.comment.add"));
  const describe = page.getByRole("dialog", { name: t("steps.comment.dialogTitle", { n: 2, title: remove }) });
  const field = describe.getByRole("textbox", { name: t("steps.comment.title") });
  await expect(field).toBeFocused();
  await expectAccessible(page, "writing a description");
  await field.fill(NOTE);
  await describe.getByRole("tab", { name: t("steps.comment.preview") }).click();
  await expect(describe.getByRole("listitem")).toHaveCount(2);
  await expectAccessible(page, "the preview of a description");
  await describe.getByRole("button", { name: t("steps.comment.save") }).click();
  await expect(describe).toBeHidden();
  const note = workspace(page, t).getByRole("button", { name: t("steps.comment.of", { title: remove, text: "Registros de prueba del ERP" }) });
  await note.click();
  await expect(workspace(page, t).getByRole("link", { name: "la nota" })).toHaveAttribute("rel", "noopener noreferrer");
  await expectAccessible(page, "a step with its description open");

  // something before the step changes: other rows may be there
  await stepMenu(page, step(page, t, 1, sort), t("steps.disable"));
  await expectRows(page, t, 7);
  await expect(workspace(page, t).getByText(t("steps.checkRows"))).toBeVisible();
  await expectAccessible(page, "a step whose rows have to be checked");
  await stepMenu(page, step(page, t, 2, remove), t("steps.rowsRight"));
  await expect(workspace(page, t).getByText(t("steps.checkRows"))).toBeHidden();
  await stepMenu(page, step(page, t, 1, sort), t("steps.enable"));
  await expect(workspace(page, t).getByText(t("steps.checkRows"))).toBeVisible();
  await stepMenu(page, step(page, t, 2, remove), t("steps.rowsRight"));
  await expect(workspace(page, t).getByText(t("steps.checkRows"))).toBeHidden();

  // the code and the notebook
  await openModule(page, t, "code");
  await expect(page.getByRole("tabpanel").locator(".cm-content")).toContainText("# **Registros de prueba** del ERP");
  await expect(page.getByRole("button", { name: t("steps.comment.of", { title: remove, text: "Registros de prueba del ERP" }) })).toBeVisible();
  await expectAccessible(page, "the Code module with a described step");
  await page.getByRole("button", { name: t("code.exportNotebook") }).click();
  const notebook = page.getByRole("dialog", { name: t("code.notebookTitle") });
  await notebook.getByRole("textbox", { name: t("code.name") }).fill("filas");
  await notebook.getByRole("button", { name: t("code.export"), exact: true }).click();
  await expect(notebook.getByRole("status")).toHaveText(t("code.notebookSaved"));
  await notebook.getByRole("button", { name: t("common.close") }).first().click();
  const { cells } = JSON.parse(readFileSync(join(project, "scripts", "filas.ipynb"), "utf8")) as {
    cells: { cell_type: string; source: string[] }[];
  };
  const at = cells.findIndex((cell) => cell.source.join("") === NOTE);
  expect(cells[at].cell_type).toBe("markdown");
  expect(cells[at - 1]).toMatchObject({ cell_type: "markdown" });
  expect(cells[at - 1].source.join("")).toContain("remove_rows");
  expect(cells[at + 1].cell_type).toBe("code");
  expect(cells[at + 1].source.join("")).toContain("remove_rows");

  // saved and opened again
  await save(page, t);
  await page.getByRole("banner").getByRole("button", { name: t("topbar.home"), exact: true }).click();
  await page.getByRole("table").getByRole("button", { name, exact: true }).click();
  await page.getByRole("dialog", { name: t("modulePicker.title") }).getByRole("button", { name: t("modulePicker.open") }).click();
  await expect(page.getByRole("tabpanel").locator(".cm-content")).toContainText("# **Registros de prueba** del ERP");
  await openModule(page, t, "dataCleaning");
  await expectClients(page, t, ["Pedro", "Elena", "Luis", "Ana", "Nora", "Diego", "Raúl"]);
  await expect(note).toBeVisible();
  await expect(workspace(page, t).getByText(t("steps.checkRows"))).toBeHidden();
  expect((await steps())[1].comment).toBe(NOTE);
});
