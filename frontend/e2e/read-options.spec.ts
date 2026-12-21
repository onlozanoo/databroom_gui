import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import {
  applyStep,
  chooseFile,
  expectColumns,
  expectRows,
  importFile,
  importIt,
  importMenu,
  openOperation,
  redo,
  step,
  undo,
} from "./steps";

interface Manifest {
  ui: { active_dataset: string };
  datasets: { id: string; source: string }[];
  sources: Record<string, { path: string; converted_from?: string }>;
}

test("read options keep the steps, and Polars' notice keeps a Parquet copy", async ({ page, t, api, server, operation }) => {
  await newProject(page, api, server, `Lectura ${test.info().project.name}`);

  // semicolons, read with the default separator: one column
  await importFile(page, t, "clientes.csv");
  await expectColumns(page, t, 1);
  const duplicates = await operation("drop_duplicates");
  await applyStep(page, t, await openOperation(page, t, "clean", duplicates), 1, duplicates);
  await expectRows(page, t, 11);

  // the right separator: the step is kept and runs again
  await importMenu(page, t, t("readOptions.menu"));
  const options = page.getByRole("dialog", { name: t("readOptions.title", { dataset: "clientes" }) });
  await expect(options.getByText(t("readOptions.steps", { count: 1 }))).toBeVisible();
  await options.getByLabel(t("import.separator")).selectOption({ label: t("import.sepSemicolon") });
  const preview = options.getByRole("region", { name: t("import.previewTable") });
  await expect(preview.getByRole("columnheader", { name: "ciudad" })).toBeVisible();
  await expect(preview.getByText("Medellín")).toBeVisible(); // latin-1, read as such
  await expectAccessible(page, "the read options dialog");
  await options.getByRole("button", { name: t("readOptions.apply") }).click();
  await expect(options).toBeHidden();
  await expectColumns(page, t, 3);
  await expectRows(page, t, 11);
  await expect(step(page, t, 1, duplicates)).toBeVisible();

  // undo puts the earlier way back, redo this one
  await undo(page, t);
  await expectColumns(page, t, 1);
  await expect(step(page, t, 1, duplicates)).toBeVisible();
  await redo(page, t);
  await expectColumns(page, t, 3);

  // a file Polars cannot read directly: the notice, and a Parquet copy that it reads from then on
  const codes = await chooseFile(page, t, "codigos.csv");
  await codes.getByLabel(t("settings.engineShort")).selectOption("polars");
  await importIt(page, t, codes, "codigos");
  const notice = page.getByRole("region", { name: t("fallback.notice") });
  await expect(notice).toContainText(t("fallback.title"));
  await expectAccessible(page, "Polars' notice");
  await notice.getByRole("button", { name: t("fallback.save") }).click();
  await expect(notice).toBeHidden();
  await expectRows(page, t, 13000);

  const { manifest } = await api<{ manifest: Manifest }>("GET", "/project");
  const dataset = manifest.datasets.find((item) => item.id === manifest.ui.active_dataset)!;
  const source = manifest.sources[dataset.source];
  expect(source.path).toMatch(/\.parquet$/);
  expect(source.converted_from).toMatch(/codigos\.csv$/);
});
