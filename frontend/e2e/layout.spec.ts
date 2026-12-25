import type { Locator, Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { dataFile, expectRows, step, toolbar, workspace } from "./steps";
import { pattern } from "./texts";

/** The layout of the workspace: the size of the interface on small screens, the panel, the modules and the notices. */

const rootSize = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).fontSize);

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error(`${locator} is not shown`);
  return found;
}

test.describe("on a 1280×720 screen", () => {
  // the window of a maximized browser there: the screen without its bars
  test.use({ screen: { width: 1280, height: 720 }, viewport: { width: 1280, height: 590 } });

  test("the interface is at 80 %: as much fits as at 1080, menus open at their button and steps are dragged", async ({
    page, t, api, server, operation,
  }) => {
    await page.goto("/");
    expect(await rootSize(page)).toBe("12.8px");
    await expectAccessible(page, "Home on a small screen");

    await newProject(page, api, server, `Pequeña ${test.info().project.name}`);
    const { manifest } = await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
    const steps = ["drop_duplicates", "filter_rows"];
    await api("POST", `/datasets/${manifest.ui.active_dataset}/steps`, { function: steps[0], kwargs: {} });
    await api("POST", `/datasets/${manifest.ui.active_dataset}/steps`, { function: steps[1], kwargs: { where: "monto > 100" } });
    const [duplicates, filter] = [await operation(steps[0]), await operation(steps[1])];
    await page.reload();
    await expectRows(page, t, 6);
    await expectAccessible(page, "Data Cleaning on a small screen");
    // the whole window is used, and the twelve rows of the file would fit in it
    expect((await box(page.getByRole("contentinfo"))).y + (await box(page.getByRole("contentinfo"))).height).toBeCloseTo(590, 0);
    expect((await box(page.getByRole("gridcell").first())).height).toBe(23);

    // a menu, under its button
    const clean = toolbar(page, t).getByRole("button", { name: t("modules.dataCleaning.menu_clean") });
    const button = await box(clean);
    await clean.click();
    const menu = await box(page.getByRole("menu"));
    expect(Math.abs(menu.x - button.x)).toBeLessThan(2);
    expect(menu.y - (button.y + button.height)).toBeGreaterThanOrEqual(0);
    expect(menu.y - (button.y + button.height)).toBeLessThan(8);
    await page.keyboard.press("Escape");

    // the second step, dragged over the first with the mouse
    const handle = workspace(page, t).getByRole("button", { name: t("steps.move", { n: 2, title: filter }) });
    const [from, to] = [await box(handle), await box(step(page, t, 1, duplicates))];
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y, { steps: 3 });
    await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 8 });
    // it stays under the pointer
    const dragged = await box(handle);
    expect(Math.abs(dragged.y - to.y)).toBeLessThan(16);
    await page.mouse.up();
    await expect(step(page, t, 1, filter)).toBeVisible();
    await expect(step(page, t, 2, duplicates)).toBeVisible();
  });
});

test("the size of the interface can be chosen: the table keeps its place and its cells aligned", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Tamaño ${test.info().project.name}`);
  await api("POST", "/datasets/import", { path: dataFile("codigos.csv"), engine: "pandas" });
  await page.reload();
  await expectRows(page, t, 13_000);
  expect(await rootSize(page)).toBe("16px");

  // a cell far down is chosen
  const scroll = page.locator("[data-virtual-scroll]");
  await scroll.evaluate((element) => (element.scrollTop = 6000 * 28));
  const cell = page.locator('td[data-row="6005"][data-col="2"]');
  await cell.click();
  await expect(cell).toHaveAttribute("aria-selected", "true");

  for (const [percent, root, height] of [[80, "12.8px", 23], [90, "14.4px", 26], [100, "16px", 28]] as const) {
    await page.getByRole("banner").getByRole("button", { name: t("topbar.settings") }).click();
    const name = new Intl.NumberFormat(t.language, { style: "percent" }).format(percent / 100);
    await page.getByRole("menuitemradio", { name, exact: true }).click();
    await expect.poll(() => rootSize(page)).toBe(root);
    await expect(cell).toBeVisible();
    await expect(cell).toHaveAttribute("aria-selected", "true");
    const [value, number, header, area] = [
      await box(cell),
      await box(page.locator('th[data-row="6005"]')),
      await box(page.locator('thead th[data-col="2"]')),
      await box(scroll),
    ];
    expect(value.height, `rows at ${percent} %`).toBe(height);
    expect(number.y).toBe(value.y); // the row number beside its row
    expect(header.x).toBe(value.x); // the header over its column
    expect(header.width).toBe(value.width);
    expect(value.y).toBeGreaterThan(area.y);
    expect(value.y + value.height).toBeLessThan(area.y + area.height);
    await expectAccessible(page, `Data Cleaning at ${percent} %`);
  }

  // it is remembered on this computer, and applied before the app starts
  await page.getByRole("banner").getByRole("button", { name: t("topbar.home") }).click();
  await page.goto("/settings");
  await page.getByRole("radio", { name: /80/ }).first().check();
  await page.reload();
  expect(await rootSize(page)).toBe("12.8px");
  await expectAccessible(page, "Settings");
});

test("the workspace panel is as wide as the user wants, with the mouse and with the keyboard", async ({ page, t, api, server }) => {
  // setViewportSize changes the screen too, and the automatic size of the interface with it
  await page.addInitScript(() => localStorage.setItem("databroom.scale", "100"));
  await newProject(page, api, server, `Panel ${test.info().project.name}`);
  const { manifest } = await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  await api("POST", `/datasets/${manifest.ui.active_dataset}/steps`, { function: "drop_duplicates", kwargs: {} });
  await page.reload();
  await expectRows(page, t, 11);
  const panel = workspace(page, t);
  const edge = page.getByRole("separator", { name: t("workspace.resize") });
  const drag = async (by: number) => {
    const { x, y, width } = await box(edge);
    await page.mouse.move(x + width / 2, y + 300);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + by, y + 320, { steps: 6 });
    await page.mouse.up();
  };
  expect((await box(panel)).width).toBe(240);

  await drag(160);
  expect((await box(panel)).width).toBe(400);
  expect((await box(page.getByRole("main"))).x).toBe(400); // the module takes the rest
  await expectAccessible(page, "a wide workspace panel");
  await page.reload();
  await expectRows(page, t, 11);
  expect((await box(panel)).width).toBe(400);
  // the same in the other modules; Home keeps its own
  await page.goto("/m/code");
  await expect(page.locator(".cm-content").first()).toBeVisible();
  expect((await box(panel)).width).toBe(400);
  await expectAccessible(page, "Code beside a wide workspace panel");
  await page.goto("/modules");
  expect((await box(page.getByRole("navigation", { name: t("home.navLabel") }))).width).toBe(240);
  await page.goto("/m/data-cleaning");
  await expectRows(page, t, 11);

  // never narrower or wider than its limits: 560 px, and 45 % of the window (1280 px: 576)
  await drag(900);
  expect((await box(panel)).width).toBe(560);
  await expectAccessible(page, "the widest workspace panel");
  await page.setViewportSize({ width: 1100, height: 800 });
  expect((await box(panel)).width).toBe(495);
  await page.setViewportSize({ width: 1280, height: 800 });
  await drag(-900);
  expect((await box(panel)).width).toBe(200);
  await edge.dblclick();
  expect((await box(panel)).width).toBe(240);

  await edge.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect((await box(panel)).width).toBe(272);
  await page.keyboard.press("Home");
  expect((await box(panel)).width).toBe(200);
});

test("the modules drop from the top bar over the screen, and each one is described under the pointer", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Módulos ${test.info().project.name}`);
  await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  await page.reload();
  await expectRows(page, t, 12);
  const button = page.getByRole("button", { name: t("topbar.moduleInUse", { module: t("modules.dataCleaning.title") }) });
  await expect(button).toHaveText(t("modules.dataCleaning.title"));
  const table = page.locator("[data-virtual-scroll]");
  const before = await box(table);
  const top = await box(button);

  await button.click();
  const menu = page.getByRole("menu");
  await expectAccessible(page, "the modules menu");
  const code = menu.getByRole("menuitem", { name: t("modules.code.title"), exact: true });
  const [list, item] = [await box(menu), await box(code)];
  expect(list.y).toBeGreaterThan(top.y + top.height);
  expect(await box(table)).toEqual(before); // over the screen: nothing moves
  const description = page.getByTestId("module-description");
  await expect(description).toContainText(t("modules.dataCleaning.description"));
  await code.hover();
  await expect(description).toContainText(t("modules.code.description"));
  expect(await box(code)).toEqual(item); // nor does the list
  expect(await box(menu)).toEqual(list);
  await expectAccessible(page, "a module under the pointer");

  await code.click();
  await expect(page).toHaveURL(/\/m\/code$/);
  await expect(page.getByRole("button", { name: t("topbar.moduleInUse", { module: t("modules.code.title") }) })).toBeVisible();
});

test("the notices of a dataset are tabs at the right edge: they take no room and open over the table", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Avisos ${test.info().project.name}`);
  // the first 12500 rows, with the text Polars cannot read as a number: both notices
  await api("POST", "/datasets/import", { path: dataFile("codigos.csv"), engine: "polars", sample: { rows: 12_500, take: "first" } });
  await page.reload();
  await expectRows(page, t, 12_500);
  const sample = page.getByRole("button", { name: pattern(t, "sample.title", ["sample"]) });
  const fallback = page.getByRole("button", { name: t("fallback.title") });
  const table = page.locator("[data-virtual-scroll]");
  const [before, rest] = [await box(table), await box(sample)];
  // between the table and the edge of the window, one under the other, beside the tabs of the views
  expect(rest.x + rest.width).toBe(1280);
  expect(rest.x).toBeGreaterThanOrEqual(before.x + before.width);
  expect(rest.y).toBeCloseTo((await box(page.getByRole("tablist"))).y, 0);
  expect((await box(fallback)).y).toBeGreaterThan(rest.y + rest.height);
  await expectAccessible(page, "the notices' tabs");

  // it comes out a little under the pointer, and opens with a click
  await sample.hover();
  await expect.poll(async () => (await box(sample)).width).toBe(34);
  const notice = page.getByRole("region", { name: t("sample.notice") });
  await expect(notice).toBeHidden();
  await page.mouse.down();
  await page.mouse.up();
  await expect(notice).toContainText(t("sample.approximate"));
  expect(await box(table)).toEqual(before); // the table has not moved
  await expectAccessible(page, "the sample's notice");

  // it stays while the pointer is in it, and closes when it leaves
  const area = await box(notice);
  await page.mouse.move(area.x + 20, area.y + area.height - 8, { steps: 5 });
  await page.waitForTimeout(500);
  await expect(notice).toBeVisible();
  await page.mouse.move(area.x - 60, area.y + area.height + 60, { steps: 5 });
  await expect(notice).toBeHidden();
  await expect.poll(async () => (await box(sample)).width).toBe(24);

  // the other one, with the keyboard; the dialog of an action gives the focus back to its tab
  await fallback.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: t("fallback.notice") })).toContainText(t("fallback.text"));
  await expectAccessible(page, "Polars' notice");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: t("fallback.notice") })).toBeHidden();
  await expect(fallback).toBeFocused();
  await sample.click();
  await notice.getByRole("button", { name: t("sample.change") }).click();
  await expect(page.getByRole("dialog", { name: t("sample.dialogTitle") })).toBeVisible();
  await expect(notice).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(sample).toBeFocused();
});

test("the menus of nodes and their search are one row on a 1280 px window", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Menús ${test.info().project.name}`);
  await api("POST", "/workflows", { name: "Menús" });
  await page.goto("/m/pipeline-builder");
  const palette = page.getByRole("region", { name: t("pipeline.palette"), exact: true });
  const first = await box(palette.getByRole("button").first());
  const search = await box(palette.getByRole("searchbox"));
  // a second row would leave less room for the canvas, and its nodes smaller
  expect(search.y).toBeLessThan(first.y + first.height);
  expect((await box(palette)).height).toBeLessThan(1.5 * search.height);
  expect(search.width).toBeGreaterThanOrEqual(128);
});
