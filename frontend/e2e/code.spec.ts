import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { dataFile, workspace } from "./steps";
import { pattern } from "./texts";

test("Code: the steps' code in several languages, a notebook, and a saved script that runs", async ({ page, context, t, api, server }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const project = await newProject(page, api, server, `Código ${test.info().project.name}`);
  // a dataset with two steps, made through the API: this journey is about the code
  const state = await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  const id = state.manifest.ui.active_dataset;
  await api("POST", `/datasets/${id}/steps`, { function: "drop_duplicates", kwargs: {} });
  await api("POST", `/datasets/${id}/steps`, { function: "filter_rows", kwargs: { where: "monto > 100" } });

  await page.goto("/m/code");
  // the editor draws only the lines in view: the whole script is read as Copy puts it in the clipboard
  const editor = page.getByRole("tabpanel").locator(".cm-content");
  const copy = page.getByRole("button", { name: t("code.copy"), exact: true });
  const expectCode = async (mode: string, marker: string, ...parts: string[]) => {
    await expect(editor).toHaveAttribute("data-language", mode);
    let code = "";
    await expect
      .poll(async () => {
        await copy.click();
        code = await page.evaluate(() => navigator.clipboard.readText());
        return code;
      })
      .toContain(marker);
    for (const part of parts) expect(code).toContain(part);
  };
  const language = page.getByLabel(t("code.language"));
  await expectCode("python", "from databroom import", "drop_duplicates", "monto > 100"); // the Databroom API first
  await expect(page.getByText(t("code.copied"))).toBeVisible();
  await expectAccessible(page, "the Code module");
  await language.selectOption("r");
  await expectCode("r", "library(tidyverse)", "monto > 100");
  await language.selectOption("pandas");
  await expectCode("python", "import pandas", "# Step 2: filter_rows", "_t['monto'], '>', 100");

  // a notebook in the project's scripts folder
  await page.getByRole("button", { name: t("code.exportNotebook") }).click();
  const notebook = page.getByRole("dialog", { name: t("code.notebookTitle") });
  await notebook.getByRole("textbox", { name: t("code.name") }).fill("ventas_limpias");
  await expectAccessible(page, "the notebook dialog");
  await notebook.getByRole("button", { name: t("code.export"), exact: true }).click();
  await expect(notebook.getByRole("status")).toHaveText(t("code.notebookSaved"));
  await notebook.getByRole("button", { name: t("common.close") }).first().click();
  const cells = JSON.parse(readFileSync(join(project, "scripts", "ventas_limpias.ipynb"), "utf8")).cells as { source: string[] }[];
  expect(cells.map((cell) => cell.source.join("")).join("\n")).toContain("drop_duplicates");

  // a script saved in the project, opened from the workspace and run once trusted
  await page.getByRole("button", { name: t("code.saveScript") }).click();
  const save = page.getByRole("dialog", { name: t("code.saveTitle") });
  await save.getByRole("textbox", { name: t("code.name") }).fill("limpiar");
  await save.getByRole("button", { name: t("code.save"), exact: true }).click();
  await expect(save.getByRole("status")).toHaveText(t("code.saved"));
  await save.getByRole("button", { name: t("common.close") }).first().click();
  await workspace(page, t).getByRole("button", { name: t("code.openScript", { name: "limpiar.py" }) }).click();
  await page.getByRole("button", { name: t("runs.run"), exact: true }).click();
  const trust = page.getByRole("dialog", { name: t("runs.trustTitle", { name: "limpiar" }) });
  await trust.getByRole("checkbox", { name: t("runs.trustCheck") }).check();
  await expectAccessible(page, "the run confirmation");
  await trust.getByRole("button", { name: t("runs.run"), exact: true }).click();
  await expect(page.getByText(pattern(t, "runs.status_succeeded", ["elapsed"]))).toBeVisible({ timeout: 60_000 });
  // 12 rows, one repeated, 6 above 100
  await expect(page.getByRole("log", { name: t("runs.outputOf", { name: "limpiar" }) })).toContainText("Final shape: (6, 3)");
  await expectAccessible(page, "a script and its console");
});
