import { expect, test } from "./fixtures";
import { applyStep, chooseFile, expectRows, importFile, importIt, openOperation, redo, save, step, undo, workspace } from "./steps";

test("a new project: CSV, Excel and pickle, steps, undo and redo, save and open it again", async ({ page, t, operation, api }) => {
  const name = `Ventas ${test.info().project.name}`;

  // a new project from Home, in the default location; the theme follows the system's
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", test.info().project.use.colorScheme!);
  await page.getByRole("button", { name: t("home.newProject") }).click();
  const create = page.getByRole("dialog", { name: t("dialogs.newProjectTitle") });
  await create.getByRole("textbox", { name: t("dialogs.projectName") }).fill(name);
  await create.getByRole("button", { name: t("dialogs.create") }).click();
  await page.getByRole("dialog", { name: t("modulePicker.title") }).getByRole("button", { name: t("modulePicker.open") }).click();
  await expect(page).toHaveURL(/\/m\/data-cleaning$/);

  // a CSV
  await importFile(page, t, "ventas.csv");
  await expectRows(page, t, 12);

  // the second sheet of an Excel book
  const excel = await chooseFile(page, t, "ventas.xlsx");
  await excel.getByLabel(t("import.sheet")).selectOption("Febrero");
  await expect(excel.getByText(t("import.previewAll", { count: 7, rows: 7, columns: "" }).replace(" · ", ""))).toBeVisible();
  await importIt(page, t, excel, "ventas");
  await expectRows(page, t, 7);

  // a pickle: read only once the user trusts it
  const pickle = await chooseFile(page, t, "ventas.pkl");
  await expect(pickle.getByText(t("import.pickleWarning"))).toBeVisible();
  await expect(pickle.getByRole("button", { name: t("import.action"), exact: true })).toBeDisabled();
  await pickle.getByRole("checkbox", { name: t("import.trust") }).check();
  await importIt(page, t, pickle, "ventas");
  await expectRows(page, t, 12);
  const datasets = workspace(page, t).getByRole("list", { name: t("workspace.datasets") }).getByRole("listitem");
  await expect(datasets).toHaveCount(3);

  // steps on the pickle's dataset
  const duplicates = await operation("drop_duplicates");
  await applyStep(page, t, await openOperation(page, t, "clean", duplicates), 1, duplicates);
  await expectRows(page, t, 11);

  // undo and redo
  await undo(page, t);
  await expect(step(page, t, 1, duplicates)).toBeHidden();
  await expectRows(page, t, 12);
  await redo(page, t);
  await expect(step(page, t, 1, duplicates)).toBeVisible();
  await expectRows(page, t, 11);

  // saved, closed by going Home, and opened again from the recent projects
  await save(page, t);
  await page.getByRole("banner").getByRole("button", { name: t("topbar.home"), exact: true }).click();
  await page.getByRole("table").getByRole("button", { name, exact: true }).click();
  await page.getByRole("dialog", { name: t("modulePicker.title") }).getByRole("button", { name: t("modulePicker.open") }).click();
  await expect(datasets).toHaveCount(3);
  await expect(step(page, t, 1, duplicates)).toBeVisible();
  await expectRows(page, t, 11);

  const project = await api<{ dirty: boolean; manifest: { datasets: { steps: unknown[] }[] } }>("GET", "/project");
  expect(project.dirty).toBe(false);
  expect(project.manifest.datasets.map((dataset) => dataset.steps.length)).toEqual([0, 0, 1]);
});
