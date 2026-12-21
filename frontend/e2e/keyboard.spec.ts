import { expect, type Locator, type Page } from "@playwright/test";

import { DATA, test } from "./fixtures";
import { expectRows, step, toolbar, workspace } from "./steps";

/*
 * DESIGN_GUIDE section 9: the whole flow can be done with the keyboard. A project is created, a CSV imported, a step
 * applied and the project saved with Tab, Shift+Tab, the arrows, Enter, Escape and typing only; every element the
 * focus passes through has to show it.
 */

/** What the focused element shows as its focus: its own outline or shadow, or the outline of a container that draws
 *  it (the table's scroll area, CodeMirror's frame). An empty string when nothing shows it. */
async function focusShown(page: Page): Promise<{ element: string; shown: boolean }> {
  return page.evaluate(() => {
    const focused = document.activeElement as HTMLElement | null;
    if (!focused || focused === document.body) return { element: "body", shown: true };
    const describe = (element: HTMLElement) =>
      `${element.tagName.toLowerCase()}${element.getAttribute("role") ? `[role=${element.getAttribute("role")}]` : ""} ` +
      `"${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40)}"`;
    const outlined = (element: Element) => {
      const style = getComputedStyle(element);
      return style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
    };
    let shown = outlined(focused) || getComputedStyle(focused).boxShadow !== "none";
    for (let parent = focused.parentElement, level = 0; !shown && parent && level < 3; parent = parent.parentElement, level++) {
      shown = outlined(parent);
    }
    return { element: describe(focused), shown };
  });
}

/** Presses Tab (Shift+Tab with ``back``) until ``target`` has the focus; fails when it cannot be reached. */
async function tabTo(page: Page, target: Locator, { back = false, max = 60 } = {}): Promise<void> {
  await expect(target).toBeVisible();
  const unshown: string[] = [];
  for (let presses = 0; presses <= max; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      expect(unshown, "focused elements that do not show the focus").toEqual([]);
      return;
    }
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
    const focus = await focusShown(page);
    if (!focus.shown) unshown.push(focus.element);
  }
  throw new Error(`${max} presses of ${back ? "Shift+Tab" : "Tab"} did not reach ${target}`);
}

/** Presses ``key`` until ``target`` has the focus (a menu's arrows). */
async function arrowTo(page: Page, target: Locator, key = "ArrowDown", max = 30): Promise<void> {
  for (let presses = 0; presses <= max; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  throw new Error(`${max} presses of ${key} did not reach ${target}`);
}

test("the keyboard alone: a new project, an import, a step and saving", async ({ page, t, api, operation }) => {
  const name = `Teclado ${test.info().project.name}`;
  const duplicates = await operation("drop_duplicates");
  await page.goto("/");

  // a new project
  await tabTo(page, page.getByRole("button", { name: t("home.newProject") }));
  await page.keyboard.press("Enter");
  const create = page.getByRole("dialog", { name: t("dialogs.newProjectTitle") });
  await tabTo(page, create.getByRole("textbox", { name: t("dialogs.projectName") }));
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(name);
  await tabTo(page, create.getByRole("button", { name: t("dialogs.create") }));
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: t("modulePicker.title") });
  await tabTo(page, picker.getByRole("button", { name: t("modulePicker.open") }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/m\/data-cleaning$/);

  // a CSV: the folder typed in the path, the file chosen in the list
  await tabTo(page, workspace(page, t).getByRole("button", { name: t("datasets.import") }));
  await page.keyboard.press("Enter");
  const browse = page.getByRole("dialog", { name: t("import.title") });
  await tabTo(page, browse.getByRole("textbox", { name: t("folders.path") }));
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(DATA);
  await page.keyboard.press("Enter");
  const file = browse.getByRole("list", { name: t("folders.listFiles", { path: DATA }) }).getByRole("button", { name: "ventas.csv" });
  await tabTo(page, file);
  await page.keyboard.press("Enter"); // chooses it
  await page.keyboard.press("Enter"); // and opens it
  const configure = page.getByRole("dialog", { name: t("import.configureTitle", { file: "ventas.csv" }) });
  await tabTo(page, configure.getByRole("button", { name: t("import.action"), exact: true }));
  await page.keyboard.press("Enter");
  await expect(configure).toBeHidden();
  await expectRows(page, t, 12);

  // a step from the toolbar's menu: Escape closes the menu where it opened, and the arrows go through its items
  const clean = toolbar(page, t).getByRole("button", { name: t("modules.dataCleaning.menu_clean") });
  await tabTo(page, clean);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(clean).toBeFocused();
  await page.keyboard.press("Enter");
  await arrowTo(page, page.getByRole("menuitem", { name: `${duplicates}…`, exact: true }));
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: duplicates });
  await tabTo(page, dialog.getByRole("button", { name: t("operations.apply") }));
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(step(page, t, 1, duplicates)).toBeVisible();
  await expectRows(page, t, 11);

  // saved with Ctrl+S
  await page.keyboard.press("ControlOrMeta+S");
  await expect(page.getByRole("banner").getByRole("status")).toBeHidden(); // "● Unsaved"
  const project = await api<{ dirty: boolean; manifest: { name: string; datasets: { steps: unknown[] }[] } }>("GET", "/project");
  expect(project.dirty).toBe(false);
  expect(project.manifest.name).toBe(name);
  expect(project.manifest.datasets.map((dataset) => dataset.steps.length)).toEqual([1]);
});
