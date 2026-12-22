import { join } from "node:path";

import { expectAccessible } from "./a11y";
import { DATA, expect, newProject, test } from "./fixtures";
import { expectColumns, expectRows, workspace } from "./steps";
import { number } from "./texts";

interface Manifest {
  datasets: { name: string; source: string }[];
  sources: Record<string, { path: string; storage: string; read_options?: Record<string, string> }>;
}

test("a whole folder: choose its files, one configuration per type and another for a file", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Carpeta ${test.info().project.name}`);
  const folder = join(DATA, "lote");

  // from the file browser, the folder shown
  const opener = workspace(page, t).getByRole("button", { name: t("datasets.import") });
  await opener.click();
  const browse = page.getByRole("dialog", { name: t("import.title") });
  await browse.getByRole("textbox", { name: t("folders.path") }).fill(folder);
  await browse.getByRole("button", { name: t("folders.go"), exact: true }).click();
  await expect(browse.getByRole("list", { name: t("folders.listFiles", { path: folder }) })).toBeVisible();
  await browse.getByRole("button", { name: t("importFolder.open") }).click();

  // the files found, with those of the subfolders; the pickle is left out unless it is chosen
  const choose = page.getByRole("dialog", { name: t("importFolder.title") });
  const box = (name: string) => choose.getByRole("checkbox", { name, exact: true });
  await expect(box("enero.csv")).toBeChecked();
  await expect(box("ventas.pkl")).not.toBeChecked();
  await expect(box("2024/enero.csv")).toBeHidden();
  await box(t("importFolder.recursive")).check();
  await expect(box("2024/enero.csv")).toBeChecked();
  await expect(choose.getByRole("row")).toHaveCount(8);
  await expectAccessible(page, "the files of a folder");
  await choose.getByRole("button", { name: t("import.next") }).click();

  // semicolons for all the text files; the one with commas is seen and gets its own
  const configure = page.getByRole("dialog", { name: t("importFolder.configureTitle", { count: 6, files: number(t, 6) }) });
  const tree = configure.getByRole("list", { name: t("importFolder.tree") });
  const preview = configure.getByRole("region", { name: t("import.previewTable") });
  await expect(configure.getByRole("heading", { name: t("importFolder.all_csv") })).toBeVisible();
  await configure.getByLabel(t("import.separator")).selectOption({ label: t("import.sepSemicolon") });
  await expect(preview.getByRole("columnheader", { name: "ciudad" })).toBeVisible();
  await expectAccessible(page, "the options of the files of a type");
  const march = tree.getByRole("button", { name: /^marzo\.csv/ });
  await expect(march).toHaveAccessibleName(`marzo.csv ${t("importFolder.otherSeparator")}`);
  await march.click();
  await configure.getByRole("button", { name: t("importFolder.useHere") }).click();
  await expect(configure.getByLabel(t("import.separator"))).toHaveValue(",");
  await expect(preview.getByRole("columnheader", { name: "ciudad" })).toBeVisible();
  await configure.getByRole("textbox", { name: t("import.name") }).fill("Marzo completo");
  await expectAccessible(page, "the options of one file");
  await tree.getByRole("button", { name: new RegExp(`^${t("importFolder.type_excel")}`) }).click();
  await configure.getByLabel(t("import.sheet")).selectOption("Febrero");
  await expect(preview.getByText("Nora")).toBeVisible();

  // the broken file does not stop the others
  await configure.getByRole("button", { name: t("importFolder.action", { count: 6, files: number(t, 6) }) }).click();
  await expect(configure.getByRole("status").filter({ hasText: t("importFolder.failed", { count: 1 }) })).toBeVisible();
  await expect(configure.getByRole("heading", { name: "roto.json" })).toBeVisible();
  await expect(configure.getByText(/Error loading JSON/)).toBeVisible();
  await expectAccessible(page, "a file of a folder that could not be imported");
  await configure.getByRole("button", { name: t("common.close"), exact: true }).last().click(); // the first is the ×
  await expect(configure).toBeHidden();
  await expect(opener).toBeFocused();

  // imported in the order of the list, each in its way; the first one is shown, and the files stay where they are
  const datasets = workspace(page, t).getByRole("list", { name: t("workspace.datasets") });
  await expect(datasets.getByRole("listitem")).toHaveCount(5);
  await expectRows(page, t, 5);
  const { manifest } = await api<{ manifest: Manifest }>("GET", "/project");
  const read = manifest.datasets.map(({ name, source }) => [name, manifest.sources[source].read_options, manifest.sources[source].storage]);
  expect(read).toEqual([
    ["enero", { sep: ";" }, "linked"],
    ["febrero", { sep: ";" }, "linked"],
    ["libro", { sheet_name: "Febrero" }, "linked"],
    ["Marzo completo", { sep: "," }, "linked"],
    ["2024 - enero", { sep: ";" }, "linked"],
  ]);
  await datasets.getByRole("button", { name: "Marzo completo", exact: true }).click();
  await expectRows(page, t, 12);
  await expectColumns(page, t, 3);
});
