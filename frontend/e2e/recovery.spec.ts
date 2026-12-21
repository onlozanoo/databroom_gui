import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expectAccessible } from "./a11y";
import { expect, test } from "./fixtures";
import { applyStep, dataFile, expectRows, openOperation, step } from "./steps";
import { pattern } from "./texts";

test("recovery: the unsaved changes of a server that died come back", async ({ page, t, api, server, operation }) => {
  const name = `Recuperar ${test.info().project.name}`;
  const { path } = await api("POST", "/projects", { parent: server.projects, name, discard: true });
  await api("POST", "/datasets/import", { path: dataFile("ventas.csv") });
  await api("POST", "/project/save");
  const savedSteps = () =>
    (JSON.parse(readFileSync(join(path, "project.broom.json"), "utf8")).datasets as { steps: unknown[] }[]).map((dataset) => dataset.steps.length);

  // a step, not saved; the app keeps a recovery copy
  await page.goto("/m/data-cleaning");
  const duplicates = await operation("drop_duplicates");
  await applyStep(page, t, await openOperation(page, t, "clean", duplicates), 1, duplicates);
  await expect(page.getByRole("banner").getByRole("status", { name: pattern(t, "recovery.copied", ["date"]) })).toBeVisible();

  // the server dies, as in a crash, and starts again
  await server.kill();
  await server.start();
  expect(savedSteps()).toEqual([0]);

  await page.goto("/");
  const unsaved = page.getByRole("region", { name: t("recovery.heading") });
  await expect(unsaved).toContainText(name);
  await expectAccessible(page, "Home with unsaved changes");
  await unsaved.getByRole("button", { name: t("recovery.recoverNamed", { name }) }).click();
  await page.getByRole("dialog", { name: t("modulePicker.title") }).getByRole("button", { name: t("modulePicker.open") }).click();
  await expect(step(page, t, 1, duplicates)).toBeVisible();
  await expectRows(page, t, 11);
  // recovered, still unsaved: the saved project has not changed
  await expect(page.getByRole("banner").getByRole("status")).toContainText(t("topbar.unsaved"));
  expect(savedSteps()).toEqual([0]);
});
