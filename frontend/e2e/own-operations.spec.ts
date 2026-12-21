import { expectAccessible } from "./a11y";
import { expect, test } from "./fixtures";
import { applyStep, dataFile, expectRows, importFile, step, toolbar, workspace } from "./steps";
import { pattern } from "./texts";

/** An operation as a user writes it in the Code module. */
const FUNCTION = `"""Con IVA

Multiplica una columna por 1,19."""
import pandas as pd

from databroom.custom import Column


def con_iva(df: pd.DataFrame, columna: Column) -> pd.DataFrame:
    df[columna] = (df[columna] * 1.19).round(2)
    return df
`;

test("own operations: a macro of steps and a function written in Code, applied to another dataset", async ({ page, t, api, server }) => {
  await api("POST", "/projects", { parent: server.projects, name: `Propias ${test.info().project.name}`, discard: true });
  const first = (await api("POST", "/datasets/import", { path: dataFile("ventas.csv") })).manifest.ui.active_dataset;
  await api("POST", `/datasets/${first}/steps`, { function: "drop_duplicates", kwargs: {} });
  await api("POST", `/datasets/${first}/steps`, { function: "filter_rows", kwargs: { where: "monto > 100" } });
  await page.goto("/m/data-cleaning");

  // a macro with the two steps of the dataset
  await workspace(page, t).getByRole("button", { name: t("own.macro.create") }).click();
  const create = page.getByRole("dialog", { name: t("own.macro.createTitle") });
  await create.getByRole("textbox", { name: t("own.macro.name"), exact: true }).fill("Limpiar ventas");
  await expectAccessible(page, "the macro dialog");
  await create.getByRole("button", { name: t("own.macro.submit") }).click();
  await expect(create).toBeHidden();
  const mine = workspace(page, t).getByRole("list", { name: t("own.group_project") });
  await expect(mine.getByRole("button", { name: t("own.macro.editNamed", { name: "Limpiar ventas" }) })).toBeVisible();

  // a function written in the Code module, tried and saved in the project
  await page.getByRole("navigation", { name: t("topbar.modules") }).getByRole("link", { name: t("modules.code.title") }).click();
  await workspace(page, t).getByRole("button", { name: t("own.new") }).click();
  const editor = page.getByRole("tabpanel").locator(".cm-content");
  await editor.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(FUNCTION);
  await page.getByRole("combobox", { name: "columna" }).selectOption("monto"); // its form, made from the signature
  await page.getByRole("button", { name: t("own.try"), exact: true }).click();
  // tried on the dataset as its steps leave it
  await expect(page.getByRole("status").filter({ hasText: pattern(t, "own.tryWorked", ["elapsed"], { rows: 6, columns: 3 }) })).toBeVisible();
  await expect(page.getByRole("region", { name: t("own.tryTable") }).getByRole("cell", { name: "142.8" })).toBeVisible();
  await expectAccessible(page, "an operation in the Code editor, tried");
  await page.getByRole("button", { name: t("own.saveToProject") }).click();
  await expect(page.getByText(pattern(t, "own.savedIn", ["path"]))).toBeVisible();
  await expect(mine.getByRole("button", { name: t("own.openNamed", { name: "Con IVA" }) })).toBeVisible();

  // both on another dataset, from "My operations"
  await page.getByRole("navigation", { name: t("topbar.modules") }).getByRole("link", { name: t("modules.dataCleaning.title") }).click();
  await importFile(page, t, "ventas.csv");
  await expectRows(page, t, 12);
  const choose = async (title: string) => {
    await toolbar(page, t).getByRole("button", { name: t("own.menu") }).click();
    await page.getByRole("menuitem", { name: `${title}…`, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  await applyStep(page, t, await choose("Limpiar ventas"), 1, "Limpiar ventas");
  await expectRows(page, t, 6);
  const iva = await choose("Con IVA");
  await iva.getByLabel("columna").selectOption("monto");
  await expectAccessible(page, "the form of an own operation");
  await applyStep(page, t, iva, 2, "Con IVA");
  await expect(step(page, t, 1, "Limpiar ventas")).toBeVisible();

  const { manifest } = await api("GET", "/project");
  const rows = await api("GET", `/datasets/${manifest.ui.active_dataset}/rows?offset=0&limit=10`);
  expect(rows.total_rows).toBe(6);
  expect(rows.rows.map((row: unknown[]) => row[2])).toEqual([142.8, 297.5, 368.9, 214.2, 261.8, 154.7]);
});
