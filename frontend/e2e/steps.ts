import { join } from "node:path";

import { expect, type Locator, type Page } from "@playwright/test";

import { DATA } from "./fixtures";
import { number, pattern, type Texts } from "./texts";

/** What a user does often in the journeys, through the interface. */

export function workspace(page: Page, t: Texts): Locator {
  return page.getByRole("complementary", { name: t("workspace.label") });
}

export function statusBar(page: Page, t: Texts): Locator {
  return page.getByRole("contentinfo", { name: t("status.label") });
}

/** Changes the module with the menu of the top bar. */
export async function openModule(page: Page, t: Texts, module: "code" | "dataCleaning" | "pipelineBuilder"): Promise<void> {
  await page.getByRole("banner").getByRole("button", { name: pattern(t, "topbar.moduleInUse", ["module"]) }).click();
  await page.getByRole("menuitem", { name: t(`modules.${module}.title`), exact: true }).click();
}

/** Leaves the whole height of Pipeline Builder to the canvas, and fits the graph in it. */
export async function hideResults(page: Page, t: Texts): Promise<void> {
  await page.getByRole("button", { name: t("pipeline.hideResults") }).click();
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
}

/** Opens a notice of the dataset from its tab at the right edge: its box, which closes when the pointer leaves it. */
export async function openNotice(page: Page, t: Texts, notice: "sample" | "fallback"): Promise<Locator> {
  await page.getByRole("button", { name: pattern(t, `${notice}.title`, ["sample"]) }).click();
  return page.getByRole("region", { name: t(`${notice}.notice`) });
}

/** The rows of the state shown, as the status bar says them. */
export async function expectRows(page: Page, t: Texts, rows: number): Promise<void> {
  await expect(statusBar(page, t)).toContainText(`${t("status.rows")}: ${number(t, rows)}`);
}

export async function expectColumns(page: Page, t: Texts, columns: number): Promise<void> {
  await expect(statusBar(page, t)).toContainText(`${t("status.columns")}: ${number(t, columns)}`);
}

export function toolbar(page: Page, t: Texts): Locator {
  return page.getByRole("toolbar", { name: t("modules.dataCleaning.toolbar") });
}

/** Opens an item of the Data Cleaning toolbar's Import menu. */
export async function importMenu(page: Page, t: Texts, item: string): Promise<void> {
  await toolbar(page, t).getByRole("button", { name: t("modules.dataCleaning.menuImport") }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

export async function undo(page: Page, t: Texts): Promise<void> {
  await toolbar(page, t).getByRole("button", { name: t("modules.dataCleaning.undo") }).click();
}

export async function redo(page: Page, t: Texts): Promise<void> {
  await toolbar(page, t).getByRole("button", { name: t("modules.dataCleaning.redo") }).click();
}

/** Opens "Import data", goes to the data folder and opens ``file``: the dialog that sets how it is read. */
export async function chooseFile(page: Page, t: Texts, file: string, folder = DATA): Promise<Locator> {
  await workspace(page, t).getByRole("button", { name: t("datasets.import") }).click();
  const browse = page.getByRole("dialog", { name: t("import.title") });
  await browse.getByRole("textbox", { name: t("folders.path") }).fill(folder);
  await browse.getByRole("button", { name: t("folders.go"), exact: true }).click();
  await browse.getByRole("list", { name: t("folders.listFiles", { path: folder }) }).getByRole("button", { name: file }).dblclick();
  const dialog = page.getByRole("dialog", { name: t("import.configureTitle", { file }) });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Presses Import in the dialog of ``chooseFile`` and waits until the dataset is in the workspace. */
export async function importIt(page: Page, t: Texts, dialog: Locator, dataset: string): Promise<void> {
  await dialog.getByRole("button", { name: t("import.action"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(workspace(page, t).getByRole("list", { name: t("workspace.datasets") })).toContainText(dataset);
}

export async function importFile(page: Page, t: Texts, file: string, dataset = file.replace(/\.[^.]+$/, "")): Promise<void> {
  await importIt(page, t, await chooseFile(page, t, file), dataset);
}

/** Opens a Core operation from a toolbar menu: its dialog. */
export async function openOperation(page: Page, t: Texts, menu: "clean" | "transform" | "combine", title: string): Promise<Locator> {
  await toolbar(page, t).getByRole("button", { name: t(`modules.dataCleaning.menu_${menu}`) }).click();
  await page.getByRole("menuitem", { name: `${title}…`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Presses "Apply step" and waits until the step is the ``n``th of the list. */
export async function applyStep(page: Page, t: Texts, dialog: Locator, n: number, title: string): Promise<void> {
  await dialog.getByRole("button", { name: t("operations.apply") }).click();
  await expect(dialog).toBeHidden();
  await expect(step(page, t, n, title)).toBeVisible();
}

/** The ``n``th step of the steps panel (its actions button). */
export function step(page: Page, t: Texts, n: number, title: string): Locator {
  return workspace(page, t).getByRole("button", { name: t("steps.actions", { n, title }) });
}

/** Saves with the top bar's button and waits until the project has no unsaved changes. */
export async function save(page: Page, t: Texts): Promise<void> {
  const banner = page.getByRole("banner");
  await banner.getByRole("button", { name: t("topbar.save"), exact: true }).click();
  await expect(banner.getByRole("status")).toBeHidden(); // "● Unsaved"
}

export function dataFile(name: string): string {
  return join(DATA, name);
}
