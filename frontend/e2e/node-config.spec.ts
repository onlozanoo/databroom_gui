import type { Page } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test, type Api } from "./fixtures";
import { hideResults, importFile, openModule } from "./steps";

interface Node {
  id: string;
  kind: string;
  config: Record<string, unknown>;
}
interface Workflow {
  id: string;
  revision: string;
  document: { definition: { nodes: Node[]; edges: unknown[] }; presentation: Record<string, unknown> };
}

/** ventas -> three filters in a row -> drop columns -> output, drawn where each can be reached. */
async function chain(api: Api): Promise<string> {
  const { workflow } = await api<{ workflow: Workflow }>("POST", "/workflows", { name: "Ajustes" });
  const filter = (id: string) => ({ id, kind: "operation", config: { operation: "filter_rows", kwargs: {} } });
  const nodes: Node[] = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    filter("f1"), filter("f2"), filter("f3"),
    { id: "d", kind: "operation", config: { operation: "drop_columns", kwargs: {} } },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  const edges = nodes.slice(1).map((node, index) => ({
    id: `e${index}`,
    from: { node: nodes[index].id, port: index ? "result" : "dataset" },
    to: { node: node.id, port: "input" },
  }));
  const at = [[0, 0], [0, 140], [280, 140], [560, 140], [280, 420], [280, 560]];
  workflow.document.definition = { ...workflow.document.definition, nodes, edges };
  workflow.document.presentation = {
    positions: Object.fromEntries(nodes.map((node, index) => [node.id, { x: at[index][0], y: at[index][1] }])),
  };
  await api("PUT", `/workflows/${workflow.id}`, { document: workflow.document, revision: workflow.revision });
  return workflow.id;
}

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
/** By its name: once selected, the middle of a node may be one of its fields. */
const pick = (page: Page, id: string) => node(page, id).click({ position: { x: 24, y: 14 } });

test("the parameters of a step: in the node, in the panel and in a dialog", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Parámetros ${test.info().project.name}`);
  await importFile(page, t, "ventas.csv");
  const id = await chain(api);
  const kwargs = async (step: string) => (await api<Workflow>("GET", `/workflows/${id}`))
    .document.definition.nodes.find((item) => item.id === step)!.config.kwargs;
  await openModule(page, t, "pipelineBuilder");
  await expect(page.locator(".react-flow__node")).toHaveCount(6);
  await hideResults(page, t);

  const wanted = { where: "monto > 100", keep: false };
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const configure = panel.getByRole("button", { name: t("pipeline.configure") });

  // in the node itself
  await pick(page, "f1");
  const quick = node(page, "f1");
  await quick.getByRole("textbox", { name: "where" }).fill(wanted.where);
  await page.keyboard.press("Tab");
  await quick.getByRole("checkbox", { name: "keep" }).uncheck();
  await expect.poll(() => kwargs("f1")).toEqual(wanted);
  await expectAccessible(page, "a node with its quick fields");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-config.png` });

  // in the panel
  await pick(page, "f2");
  await panel.getByRole("textbox", { name: "where" }).fill(wanted.where);
  await page.keyboard.press("Tab");
  await panel.getByRole("checkbox", { name: "keep" }).uncheck();
  await expect.poll(() => kwargs("f2")).toEqual(wanted);

  // in the dialog, with the keyboard alone
  await pick(page, "f3");
  await configure.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: t("pipeline.configureTitle", { name: await nodeTitle(page, "f3") }) });
  await dialog.getByRole("textbox", { name: "where" }).focus();
  await page.keyboard.type(wanted.where);
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("checkbox", { name: "keep" })).toBeFocused();
  await page.keyboard.press("Space");
  await expectAccessible(page, "the dialog of a step");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-dialog.png` });
  await dialog.getByRole("button", { name: t("common.save") }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(configure).toBeFocused();
  await expect.poll(() => kwargs("f3")).toEqual(wanted);

  // Core says what is wrong before anything is saved, and nothing is run
  await pick(page, "f1");
  await quick.getByRole("textbox", { name: "where" }).fill("monto >");
  await page.keyboard.press("Tab");
  await expect(quick.getByRole("alert")).toContainText("Syntax error");
  await expectAccessible(page, "a value that is refused");
  expect(await kwargs("f1")).toEqual(wanted);
  await configure.click();
  await page.getByRole("dialog").getByRole("textbox", { name: "where" }).fill("monto >");
  await page.getByRole("dialog").getByRole("button", { name: t("common.save") }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Syntax error");
  await page.keyboard.press("Escape");
  expect(await kwargs("f1")).toEqual(wanted);
  expect(await api<unknown[]>("GET", `/workflows/${id}/runs`)).toEqual([]);

  // the columns are those that reach the node
  await pick(page, "d");
  await panel.getByRole("checkbox", { name: "ciudad" }).check();
  await expect.poll(() => kwargs("d")).toEqual({ columns: ["ciudad"] });
  await expect(panel.getByRole("checkbox", { name: "monto" })).toBeVisible();
  await expectAccessible(page, "the columns of a step");

  // the panel takes another width, goes away and comes back
  const edge = page.getByRole("separator", { name: t("pipeline.resizePanel") });
  const width = async () => (await panel.boundingBox())!.width;
  const before = await width();
  await edge.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(width).toBeGreaterThan(before + 8);
  const from = (await edge.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + 200);
  await page.mouse.down();
  await page.mouse.move(from.x - 60, from.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(width).toBeGreaterThan(before + 50);
  await panel.getByRole("button", { name: t("pipeline.hidePanel") }).click();
  await expect(panel.getByRole("checkbox", { name: "ciudad" })).toHaveCount(0);
  await expectAccessible(page, "the selection panel collapsed");
  await panel.getByRole("button", { name: t("pipeline.showPanel") }).click();
  await expect(panel.getByRole("checkbox", { name: "ciudad" })).toBeChecked();
});

/** The name the node is drawn with: the title of its operation. */
const nodeTitle = async (page: Page, id: string) =>
  (await node(page, id).locator("[data-kind] > div").first().innerText()).trim();
