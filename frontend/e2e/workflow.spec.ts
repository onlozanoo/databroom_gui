import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { importFile, openModule, save } from "./steps";

interface Document {
  definition: { nodes: { kind: string }[]; edges: unknown[] };
  presentation: { positions: Record<string, { x: number; y: number }>; viewport?: { x: number; y: number; zoom: number } };
}

test("a workflow drawn on the canvas: add, connect, move, remove, save and open it again", async ({ page, t, api, server, operation }) => {
  const name = `Flujos ${test.info().project.name}`;
  await newProject(page, api, server, name);
  await importFile(page, t, "ventas.csv");
  const unique = await operation("drop_duplicates");

  await openModule(page, t, "pipelineBuilder");
  await expect(page.getByRole("heading", { name: t("pipeline.emptyTitle") })).toBeVisible();
  await expectAccessible(page, "Pipeline Builder without workflows");
  await page.getByRole("button", { name: t("pipeline.new"), exact: true }).click();
  const create = page.getByRole("dialog", { name: t("pipeline.newTitle") });
  await create.getByRole("textbox", { name: t("pipeline.name") }).fill("Mensual");
  await create.getByRole("button", { name: t("pipeline.create") }).click();
  await expect(page.getByRole("combobox", { name: t("pipeline.workflow") })).toBeVisible();

  const palette = page.getByRole("region", { name: t("pipeline.palette") });
  const canvas = page.locator(".react-flow");
  const nodes = page.locator(".react-flow__node");
  const edges = page.locator(".react-flow__edge");
  const node = (title: string) => nodes.filter({ hasText: title });
  const output = (title: string) => page.getByLabel(t("pipeline.outputHandle", { node: title }));
  const input = (title: string) =>
    page.getByLabel(t("pipeline.inputHandle", { port: t("pipeline.port_input"), node: title }));

  // the dataset with the keyboard, the step under it with a click, the output dragged to its place
  await palette.getByRole("button", { name: "ventas", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(nodes).toHaveCount(1);
  await palette.getByRole("searchbox").fill(unique);
  await palette.getByRole("button", { name: unique, exact: true }).click();
  await palette.getByRole("searchbox").fill("");
  await expect(nodes).toHaveCount(2);
  const box = (await canvas.boundingBox())!;
  await palette.getByRole("button", { name: t("pipeline.outputNode"), exact: true })
    .dragTo(canvas, { targetPosition: { x: box.width / 2, y: box.height - 90 } });
  await expect(nodes).toHaveCount(3);
  await page.getByRole("button", { name: t("pipeline.fit") }).click();

  await output("ventas").dragTo(input(unique));
  await expect(edges).toHaveCount(1);
  await output(unique).dragTo(input("result"));
  await expect(edges).toHaveCount(2);
  await expect(page.getByRole("button", { name: t("pipeline.noProblems") })).toBeVisible();
  await expectAccessible(page, "a connected workflow");

  // a second connection into the output is refused, with the reason
  await output("ventas").dragTo(input("result"));
  await expect(page.getByRole("alert")).toContainText(t("errors.workflow_port_in_use"));
  await expect(edges).toHaveCount(2);
  await page.getByRole("alert").getByRole("button", { name: t("common.close") }).click();

  // move a node, select it and see its connections in the panel
  const moving = node(unique);
  const before = (await moving.boundingBox())!;
  await page.mouse.move(before.x + 20, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + 100, before.y + before.height / 2 + 10, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await moving.boundingBox())!.x).toBeGreaterThan(before.x + 40);
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  await expect(panel.getByRole("heading", { name: unique })).toBeVisible();
  await expectAccessible(page, "a selected node");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}.png` });

  // zoom, and several nodes at once with Ctrl
  await page.getByRole("button", { name: t("pipeline.zoomOut") }).click();
  await node("result").click({ modifiers: ["Control"] });
  await expect(panel.getByRole("heading", { name: t("pipeline.selected", { count: 2 }) })).toBeVisible();

  const id = (await api<{ manifest: { workflows: { id: string }[] } }>("GET", "/project")).manifest.workflows[0].id;
  const read = async () => (await api<{ document: Document }>("GET", `/workflows/${id}`)).document;
  await expect.poll(async () => (await read()).presentation.viewport?.zoom ?? 0).toBeGreaterThan(0);
  const drawn = await read();
  expect(drawn.definition.nodes.map((item) => item.kind)).toEqual(["source", "operation", "output"]);
  // [x, y, zoom] of the view; the document keeps whole pixels and three decimals of the zoom
  const shown = async () =>
    (await page.locator(".react-flow__viewport").getAttribute("style"))!.match(/-?[\d.]+/g)!.map(Number);
  const view = await shown();
  await save(page, t);

  // closed by going Home and opened again: the same places and the same view
  await page.getByRole("banner").getByRole("button", { name: t("topbar.home"), exact: true }).click();
  await page.getByRole("table").getByRole("button", { name, exact: true }).click();
  await page.getByRole("dialog", { name: t("modulePicker.title") }).getByRole("button", { name: t("modulePicker.open") }).click();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(2);
  expect((await read()).presentation).toEqual(drawn.presentation);
  await expect.poll(async () => {
    const [x, y, zoom] = await shown();
    return Math.abs(x - view[0]) <= 1 && Math.abs(y - view[1]) <= 1 && Math.abs(zoom - view[2]) <= 0.001;
  }).toBe(true);

  // a connection removed with the Delete key, then a node with its own from the panel
  await edges.first().click();
  await page.keyboard.press("Delete");
  await expect(edges).toHaveCount(1);
  await node(unique).click();
  await panel.getByRole("button", { name: t("pipeline.remove") }).click();
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(0);
  await expect(page.getByRole("button", { name: t("pipeline.problems", { count: 1 }) })).toBeVisible();

  // with the keyboard alone (a key first, so that focus shows as when reached with it): focus, select and remove a node
  await page.getByRole("button", { name: t("pipeline.fit") }).focus();
  await page.keyboard.press("Shift+Tab");
  await node("result").focus();
  await expect(node("result")).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("heading", { name: "result" })).toBeVisible();
  await page.keyboard.press("Delete");
  await expect(nodes).toHaveCount(1);
});
