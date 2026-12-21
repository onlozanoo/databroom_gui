import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expectAccessible } from "./a11y";
import { expect, test } from "./fixtures";
import { chooseFile, expectRows, importIt, statusBar, toolbar } from "./steps";
import { number, pattern } from "./texts";

const ROWS = 1_200_000; // data.py: more than 1,000,000, so the app proposes the first 100,000

test("a large file: a sample to work on, Process all, and an export with every row", async ({ page, t, api, server }) => {
  test.slow(); // over a million rows: read, filtered whole twice and written
  const { path } = await api("POST", "/projects", { parent: server.projects, name: `Grande ${test.info().project.name}`, discard: true });
  await page.goto("/m/data-cleaning");

  // the rows to work on are proposed as soon as the file is chosen
  const dialog = await chooseFile(page, t, "grande.csv");
  const rows = dialog.getByRole("group", { name: t("sample.legend") });
  await expect(rows).toBeVisible();
  await expect(rows.getByText(t("sample.counting"))).toBeHidden({ timeout: 60_000 });
  await expect(rows.getByText(t("sample.total", { total: number(t, ROWS) }))).toBeVisible();
  await expect(rows.getByRole("textbox", { name: t("sample.box") })).toHaveValue(/^100[,.\s]?000$/);
  await expect(rows.getByRole("radio", { name: t("sample.take_first") })).toBeChecked();
  await expectAccessible(page, "the rows to work on");
  await importIt(page, t, dialog, "grande");
  await expectRows(page, t, 100_000);
  await expect(statusBar(page, t)).toContainText(t("sample.title", { sample: t("sample.first", { rows: number(t, 100_000) }) }));

  // a step on the sample: half of its rows
  const { manifest } = await api("GET", "/project");
  await api("POST", `/datasets/${manifest.ui.active_dataset}/steps`, { function: "filter_rows", kwargs: { where: "valor > 49" } });
  await page.reload();
  await expectRows(page, t, 50_000);

  // the steps on every row of the file
  const notice = page.getByRole("region", { name: t("sample.notice") });
  await notice.getByRole("button", { name: t("sample.processAll") }).click();
  await expect(notice).toContainText(
    t("sample.fullDone", { source: number(t, ROWS), rows: number(t, 600_000), columns: number(t, 3) }),
    { timeout: 90_000 },
  );
  await expectAccessible(page, "a sample processed whole");

  // exported whole, into the project folder
  await toolbar(page, t).getByRole("button", { name: t("modules.dataCleaning.menu_export") }).click();
  await page.getByRole("menuitem", { name: t("modules.dataCleaning.exportData"), exact: true }).click();
  const exporting = page.getByRole("dialog", { name: t("exportData.title") });
  await expect(exporting.getByText(pattern(t, "exportData.fromSample", ["sample"]))).toBeVisible();
  await exporting.getByRole("textbox", { name: t("exportData.name") }).fill("grande_filtrado");
  await exporting.getByRole("textbox", { name: t("folders.path") }).fill(path);
  await exporting.getByRole("button", { name: t("folders.go"), exact: true }).click();
  await exporting.getByRole("button", { name: t("exportData.export"), exact: true }).click();
  await expect(exporting.getByRole("status")).toHaveText(t("exportData.done", { rows: number(t, 600_000), columns: number(t, 3) }), {
    timeout: 90_000,
  });
  await expectAccessible(page, "the export done");
  const lines = readFileSync(join(path, "grande_filtrado.csv"), "utf8").trimEnd().split(/\r?\n/);
  expect(lines.length).toBe(600_001); // with its header
  expect(lines[0]).toBe("id,grupo,valor");
});
