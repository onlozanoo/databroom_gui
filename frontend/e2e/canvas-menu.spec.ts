import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { hideResults, importFile, openModule } from "./steps";

interface Document {
  definition: { nodes: { id: string; kind: string; config: { operation?: string; source?: string } }[] };
  presentation: {
    positions?: Record<string, { x: number; y: number }>;
    groups?: { id: string; annotations?: string[] }[];
    annotations?: { id: string; type: string }[];
  };
}

test("nodes inserted from the context menu of the canvas", async ({ page, t, api, server, operation }) => {
  await newProject(page, api, server, `Contextual ${test.info().project.name}`);
  await importFile(page, t, "ventas.csv");
  const unique = await operation("drop_duplicates");
  await openModule(page, t, "pipelineBuilder");
  await page.getByRole("button", { name: t("pipeline.new"), exact: true }).click();
  const create = page.getByRole("dialog", { name: t("pipeline.newTitle") });
  await create.getByRole("textbox", { name: t("pipeline.name") }).fill("Menú");
  await create.getByRole("button", { name: t("pipeline.create") }).click();
  await hideResults(page, t);

  const id = (await api<{ manifest: { workflows: { id: string }[] } }>("GET", "/project")).manifest.workflows[0].id;
  const read = async () => (await api<{ document: Document }>("GET", `/workflows/${id}`)).document;
  const canvas = page.locator(".react-flow");
  const nodes = page.locator(".react-flow__node");
  const menu = page.getByRole("menu", { name: t("pipeline.insertHere") });
  const item = (name: string) => page.getByRole("menuitem", { name, exact: true });
  /** A right click on the canvas at a place of it. */
  const ask = async (x: number, y: number) => {
    await canvas.click({ button: "right", position: { x, y } });
    await expect(menu).toBeVisible();
  };
  const family = async (name: string, entry: string) => {
    await item(t(`pipeline.group${name}`)).hover();
    await item(entry).click();
    await expect(menu).toBeHidden();
  };

  await ask(120, 60);
  await expectAccessible(page, "the context menu of the canvas");
  await family("Sources", "ventas");
  await expect(nodes).toHaveCount(1);

  // where the menu was opened: the corner of the node is at that point
  await ask(120, 260);
  await item(t("pipeline.groupTransform")).hover();
  await expectAccessible(page, "a family of the context menu");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-context.png` });
  await item(unique).click();
  await expect(nodes).toHaveCount(2);
  const step = nodes.filter({ hasText: unique });
  const [area, box] = [(await canvas.boundingBox())!, (await step.boundingBox())!];
  expect(Math.abs(box.x - (area.x + 120))).toBeLessThanOrEqual(2);
  expect(Math.abs(box.y - (area.y + 260))).toBeLessThanOrEqual(2);

  // with the keyboard, once open
  await ask(120, 440);
  await item(t("pipeline.outputNode")).focus();
  await page.keyboard.press("Enter");
  await expect(nodes).toHaveCount(3);
  await ask(400, 440);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(nodes).toHaveCount(3);

  // on a node, and on its fields, the browser's own menu
  await step.click({ button: "right", position: { x: 24, y: 14 } });
  await expect(page.getByRole("menu")).toHaveCount(0);
  await step.click({ position: { x: 24, y: 14 } });
  await step.getByRole("combobox").first().click({ button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // a group, and a note inserted on its frame goes in it
  await ask(430, 60);
  await family("Document", t("pipeline.group"));
  const frame = page.locator(".react-flow__node-group");
  await expect(frame).toHaveCount(1);
  const inside = (await frame.boundingBox())!;
  await page.mouse.click(inside.x + 60, inside.y + 80, { button: "right" });
  await family("Document", t("pipeline.note"));
  await expect.poll(async () => (await read()).presentation.annotations?.length ?? 0).toBe(1);
  const drawn = await read();
  expect(drawn.presentation.groups![0].annotations).toEqual([drawn.presentation.annotations![0].id]);
  expect(drawn.definition.nodes.map((node) => node.kind)).toEqual(["source", "operation", "output"]);

  // the narrowest window: the menu and its families stay inside it
  await page.setViewportSize({ width: 1024, height: 1000 }); // tall: the interface stays at 100 %
  const narrow = (await canvas.boundingBox())!;
  await ask(narrow.width - 30, narrow.height / 2); // the corner below is the map's
  await item(t("pipeline.groupTransform")).hover();
  for (const open of await page.getByRole("menu").all()) {
    await expect(open).toBeInViewport({ ratio: 1 });
  }
  await expect(page.getByRole("menu")).toHaveCount(2);
});
