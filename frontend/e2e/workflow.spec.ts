import { copyFileSync } from "node:fs";
import { join } from "node:path";

import type { Locator } from "@playwright/test";

import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { dataFile, hideResults, importFile, openModule, save } from "./steps";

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
  await hideResults(page, t);

  const palette = page.getByRole("region", { name: t("pipeline.palette") });
  const canvas = page.locator(".react-flow");
  const nodes = page.locator(".react-flow__node");
  const edges = page.locator(".react-flow__edge");
  const node = (title: string) => nodes.filter({ hasText: title });
  const search = async (name: string) => {
    await palette.getByRole("searchbox").fill(name);
    await palette.getByRole("button", { name, exact: true }).click();
    await palette.getByRole("searchbox").fill("");
  };
  const output = (title: string) => page.getByLabel(t("pipeline.outputHandle", { node: title }));
  const input = (title: string) =>
    page.getByLabel(t("pipeline.inputHandle", { port: t("pipeline.port_input"), node: title }));

  // the workspace panel is out of the way here, and opens on demand
  const workspace = page.getByRole("complementary", { name: t("workspace.label") });
  await expect(workspace.getByRole("list", { name: t("workspace.datasets") })).toBeHidden();
  await workspace.getByRole("button", { name: t("workspace.show") }).click();
  await expect(workspace.getByRole("list", { name: t("workspace.datasets") })).toBeVisible();
  await workspace.getByRole("button", { name: t("workspace.hide") }).click();

  // each family of nodes is a menu over the canvas, which explains itself
  await palette.getByRole("button", { name: t("pipeline.groupTransform"), exact: true }).hover();
  await expect(page.getByRole("tooltip")).toContainText(t("pipeline.helpTransform"));
  await expectAccessible(page, "the help of a menu of nodes");
  await palette.getByRole("button", { name: t("pipeline.groupTransform"), exact: true }).click();
  await expect(palette.getByRole("group", { name: t("pipeline.groupTransform") })).toBeVisible();
  await expectAccessible(page, "an open menu of nodes");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-menu.png` });
  await page.keyboard.press("Escape");

  // the dataset with the keyboard, the step under it with a click, the output dragged to its place
  await palette.getByRole("button", { name: t("pipeline.groupSources"), exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(nodes).toHaveCount(1);
  await search(unique);
  await expect(nodes).toHaveCount(2);
  const box = (await canvas.boundingBox())!;
  await palette.getByRole("button", { name: t("pipeline.groupOutput"), exact: true }).click();
  await palette.getByRole("group", { name: t("pipeline.groupOutput") }).getByRole("button", { name: t("pipeline.outputNode") })
    .dragTo(canvas, { targetPosition: { x: box.width / 2, y: box.height - 45 } });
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

test("the menus of nodes hang under their buttons and fit a narrow window", async ({ page, t, api, server }) => {
  await newProject(page, api, server, `Menús ${test.info().project.name}`);
  await importFile(page, t, "ventas.csv");
  await openModule(page, t, "pipelineBuilder");
  await page.getByRole("button", { name: t("pipeline.new"), exact: true }).click();
  const create = page.getByRole("dialog", { name: t("pipeline.newTitle") });
  await create.getByRole("textbox", { name: t("pipeline.name") }).fill("Estrecho");
  await create.getByRole("button", { name: t("pipeline.create") }).click();

  const palette = page.getByRole("region", { name: t("pipeline.palette") });
  const families = [...["Sources", "Transform", "Combine", "Output", "Document"].map((name) => t(`pipeline.group${name}`)), t("flow.group")];
  const fits = async (family: string) => {
    const trigger = palette.getByRole("button", { name: family, exact: true });
    const from = (await trigger.boundingBox())!; // before: an item of the menu may have the same name
    await trigger.click();
    const panel = palette.getByRole("group", { name: family });
    const [box, bar, width] = [
      (await panel.boundingBox())!, (await palette.boundingBox())!,
      page.viewportSize()!.width,
    ];
    // under its button, or as far left as it takes to stay inside
    const expected = Math.min(from.x, bar.x + bar.width - box.width);
    expect(Math.abs(box.x - expected), family).toBeLessThanOrEqual(2);
    expect(box.x + box.width, family).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  };
  for (const family of families) await fits(family);
  // all of them and the search in one row: a second one would leave a shorter canvas, with smaller nodes
  const search = (await palette.getByRole("searchbox").boundingBox())!;
  expect((await palette.boundingBox())!.height).toBeLessThan(1.5 * search.height);
  expect(search.width).toBeGreaterThanOrEqual(128);

  // the narrowest window the app takes, with the workspace panel as wide as it goes and the node panel open
  await page.setViewportSize({ width: 1024, height: 1000 }); // tall: the interface stays at 100 %
  await palette.getByRole("button", { name: families[3], exact: true }).click();
  await palette.getByRole("group", { name: families[3] }).getByRole("button", { name: t("pipeline.outputNode") }).click();
  await expect(page.getByRole("region", { name: t("pipeline.panel") })).toBeVisible();
  await page.getByRole("button", { name: t("workspace.show") }).click();
  const edge = page.getByRole("separator", { name: t("workspace.resize") });
  await edge.focus();
  await page.keyboard.press("End");
  for (const family of families) {
    const trigger = palette.getByRole("button", { name: family, exact: true });
    await expect(trigger).toBeInViewport({ ratio: 1 });
    expect((await trigger.boundingBox())!.width, family).toBeLessThan(64); // no room for names: icons
    await fits(family);
  }
  await page.mouse.move(0, 0); // off the button just used, so that reaching it again opens its help
  await palette.getByRole("button", { name: families[4], exact: true }).hover(); // the help gives its name
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText(families[4]);
  await expect(tip).toBeInViewport({ ratio: 1 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-narrow.png` });
  await expectAccessible(page, "menus of nodes in a narrow window");
});

/** Whether every part of ``box`` is drawn within its sides. */
const contained = (box: Locator) =>
  box.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect();
    return [...element.querySelectorAll("span, div")].every((part) => {
      const drawn = part.getBoundingClientRect();
      return drawn.left >= left - 1 && drawn.right <= right + 1;
    }) && element.scrollWidth <= element.clientWidth + 1;
  });

/** The text of ``element`` as it is drawn, line by line. */
const lines = (element: Locator) =>
  element.evaluate((root) => {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const rows: string[] = [];
    let top = -Infinity;
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      for (let index = 0; index < text.textContent!.length; index++) {
        const letter = document.createRange();
        letter.setStart(text, index);
        letter.setEnd(text, index + 1);
        const drawn = letter.getBoundingClientRect();
        if (drawn.top > top + drawn.height / 2) {
          rows.push("");
          top = drawn.top;
        }
        rows[rows.length - 1] += text.textContent![index];
      }
    }
    return rows;
  });

test("a long name without spaces stays inside its boxes", async ({ page, t, api, server }) => {
  const long = "reporte_mensual_de_ventas_por_region_y_sucursal_consolidado_2026";
  await newProject(page, api, server, `Nombres ${test.info().project.name}`);
  const file = join(server.dir, `${long}.csv`);
  copyFileSync(dataFile("ventas.csv"), file);
  await api("POST", "/datasets/import", { path: file });
  await openModule(page, t, "pipelineBuilder");
  await page.getByRole("button", { name: t("pipeline.new"), exact: true }).click();
  const create = page.getByRole("dialog", { name: t("pipeline.newTitle") });
  await create.getByRole("textbox", { name: t("pipeline.name") }).fill("Largo");
  await create.getByRole("button", { name: t("pipeline.create") }).click();

  const palette = page.getByRole("region", { name: t("pipeline.palette") });
  await palette.getByRole("button", { name: t("pipeline.groupSources"), exact: true }).click();
  const item = palette.getByRole("button", { name: long, exact: true });
  expect(await contained(item), "in the menu of sources").toBe(true);
  await item.click();

  // on the canvas the whole name is read, in as many lines as it takes
  const source = page.locator(".react-flow__node-step").filter({ hasText: long });
  await expect(source).toHaveCount(1);
  expect(await contained(source.locator("[data-kind=source]")), "in the box of the source").toBe(true);
  const rows = await lines(source.getByText(long, { exact: true }));
  expect(rows.length).toBeGreaterThan(1);
  expect(rows.slice(0, -1).filter((row) => !row.endsWith("_")), "lines broken inside a word").toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-long.png` });

  // the label of a group is one line: cut short, with the whole of it under the pointer
  await source.click();
  await page.keyboard.press("Control+g");
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  await panel.getByRole("textbox", { name: t("pipeline.label") }).fill(long);
  await page.keyboard.press("Enter");
  const frame = page.locator(".react-flow__node-group");
  await expect(frame.getByTitle(long)).toBeVisible();
  expect(await contained(frame.locator("[data-collapsed]")), "in the frame of the group").toBe(true);
  // the frame goes round the node as tall as it is drawn
  const [outer, inner] = [(await frame.boundingBox())!, (await source.boundingBox())!];
  expect(inner.y + inner.height, "the node below its frame").toBeLessThan(outer.y + outer.height);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-group.png` });
});
