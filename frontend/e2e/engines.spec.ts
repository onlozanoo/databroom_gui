import type { Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { importFile, openModule } from "./steps";

interface Workflow {
  id: string;
  revision: string;
  document: {
    definition: { nodes: { id: string; config: Record<string, unknown> }[] };
    execution: { engine: string };
    presentation: Record<string, unknown>;
  };
}

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

test("the engine of a step, of its workflow and of the project", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Motores ${test.info().project.name}`);
  await importFile(page, t, "ventas.csv");
  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Motores" });
  Object.assign(workflow.document.definition, {
    nodes: [
      { id: "s", kind: "source", config: { source: "ventas" } },
      { id: "f", kind: "operation", config: { operation: "drop_duplicates", kwargs: {} } },
    ],
    edges: [{ id: "e", from: { node: "s", port: "dataset" }, to: { node: "f", port: "input" } }],
  });
  workflow.document.presentation = { positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 } } };
  await api("PUT", `/workflows/${workflow.id}`, { document: workflow.document, revision: workflow.revision });
  await openModule(page, t, "pipelineBuilder");

  const name = (engine: string) => t(`engine.${engine}`);
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const field = panel.getByRole("combobox", { name: t("settings.engineShort"), exact: true });
  await node(page, "f").click({ position: { x: 24, y: 14 } });
  await expect(field.locator("option:checked")).toHaveText(t("pipeline.engineFrom_general", { engine: name("auto") }));
  await expect(panel.getByText(t("pipeline.engineWorks", { engine: name("pandas") }))).toBeVisible();

  // the step in the other engine: what it gets is converted, and it says so
  await field.selectOption("polars");
  await expect(panel.getByText(t("pipeline.engineConverts", { from: name("pandas"), to: name("polars"), names: "ventas" })))
    .toBeVisible();
  await expectAccessible(page, "the engine of a step");

  // the whole project in Polars: nothing is converted any more
  await page.getByRole("button", { name: t("pipeline.engineButton", { engine: name("auto") }) }).click();
  const dialog = page.getByRole("dialog", { name: t("pipeline.engineTitle") });
  await dialog.getByRole("combobox", { name: t("pipeline.engineOfProject") }).selectOption("polars");
  await expect(dialog.getByRole("combobox", { name: t("pipeline.engineOfWorkflow") }).locator("option:checked"))
    .toHaveText(t("pipeline.engineFrom_project", { engine: name("polars") }));
  await expectAccessible(page, "the engine of the workflow and of the project");
  await dialog.getByRole("button", { name: t("common.close") }).last().click();
  await expect(panel.getByText(t("pipeline.engineWorks", { engine: name("polars") }))).toBeVisible();
  await expect(panel.getByText(t("pipeline.engineConverts", { from: name("pandas"), to: name("polars"), names: "ventas" })))
    .toBeHidden();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/engines-${test.info().project.name}.png` });

  const run = await api<{ status: string; nodes: { engine: string; conversions: unknown[] }[] }>(
    "POST", `/workflows/${workflow.id}/run`,
    { revision: (await api<Workflow>("GET", `/workflows/${workflow.id}`)).revision },
  );
  expect(run.status).toBe("success");
  expect(run.nodes.map((item) => [item.engine, item.conversions.length])).toEqual([["polars", 0], ["polars", 0]]);
});
