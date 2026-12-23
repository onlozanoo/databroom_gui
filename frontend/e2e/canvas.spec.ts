import { expectAccessible } from "./a11y";
import { expect, newProject, test } from "./fixtures";
import { importFile, openModule, save } from "./steps";

interface Document {
  definition: unknown;
  presentation: {
    positions: Record<string, { x: number; y: number }>;
    groups: { id: string; label: string; collapsed?: boolean; color?: string; size: { width: number; height: number }; position: { x: number; y: number }; nodes: string[] }[];
    annotations: { id: string; type: string; text: string; size?: { width: number; height: number }; node?: string }[];
  };
}

test("a documented workflow: notes, a comment, a group, copies, undo, and all of it back after reopening", async ({ page, t, api, server, operation }) => {
  const name = `Notas ${test.info().project.name}`;
  await newProject(page, api, server, name);
  await importFile(page, t, "ventas.csv");
  const unique = await operation("drop_duplicates");
  await openModule(page, t, "pipelineBuilder");
  await page.getByRole("button", { name: t("pipeline.new"), exact: true }).click();
  const create = page.getByRole("dialog", { name: t("pipeline.newTitle") });
  await create.getByRole("textbox", { name: t("pipeline.name") }).fill("Mensual");
  await create.getByRole("button", { name: t("pipeline.create") }).click();

  const palette = page.getByRole("region", { name: t("pipeline.palette") });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const nodes = page.locator(".react-flow__node");
  const node = (title: string) => nodes.filter({ hasText: title });
  const canvas = page.locator(".react-flow");
  const undo = page.getByRole("button", { name: t("pipeline.undo"), exact: true });
  const redo = page.getByRole("button", { name: t("pipeline.redo"), exact: true });
  /** A node in the menu of its family, opened. */
  const offered = async (family: string, label: string) => {
    await palette.getByRole("button", { name: family, exact: true }).click();
    return palette.getByRole("group", { name: family }).getByRole("button", { name: label, exact: true });
  };
  const add = async (family: string, label: string) => (await offered(family, label)).click();

  await add(t("pipeline.groupSources"), "ventas");
  await palette.getByRole("searchbox").fill(unique);
  await palette.getByRole("button", { name: unique, exact: true }).click();
  await expect(nodes).toHaveCount(2);
  await add(t("pipeline.groupOutput"), t("pipeline.outputNode"));
  await expect(nodes).toHaveCount(3);
  const edges = page.locator(".react-flow__edge");
  const connect = async (into: string, from: string) => {
    await node(into).click();
    await panel.getByRole("combobox", { name: t("pipeline.input"), exact: true }).selectOption({ label: from });
  };
  await connect(unique, "ventas");
  await connect("result", unique);
  await expect(edges).toHaveCount(2);
  const id = (await api<{ manifest: { workflows: { id: string }[] } }>("GET", "/project")).manifest.workflows[0].id;
  const read = async () => (await api<{ document: Document }>("GET", `/workflows/${id}`)).document;

  // a group around the two steps, with a name and a color
  await node("ventas").click();
  await node(unique).click({ modifiers: ["Control"] });
  await panel.getByRole("button", { name: t("pipeline.groupSelection"), exact: true }).click();
  await expect(nodes).toHaveCount(4);
  // the connection inside the group is drawn over it, and can be chosen
  const line = (await edges.first().boundingBox())!;
  await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  await expect(panel.getByRole("heading", { name: t("pipeline.connectionOf", { from: "ventas", to: unique }) })).toBeVisible();
  await node(t("pipeline.groupNumber", { number: 1 })).click({ position: { x: 100, y: 12 } });
  await panel.getByRole("textbox", { name: t("pipeline.label") }).fill("Carga");
  await page.keyboard.press("Enter");
  await panel.getByRole("combobox", { name: t("pipeline.color") }).selectOption("blue");
  await expect.poll(async () => (await read()).presentation.groups[0]).toMatchObject({ label: "Carga", color: "blue" });

  // a comment on a step, then a sticky note and a Markdown text outside the group
  await node(unique).click();
  await panel.getByRole("textbox", { name: t("pipeline.comment") }).fill("Revisar las claves");
  const free = (await canvas.boundingBox())!;
  /** Drag a node of a menu to a place of the canvas as a hand does: the menu leaves the way once the drag starts. */
  const drop = async (label: string, x: number, y: number) => {
    const item = await offered(t("pipeline.groupDocument"), label);
    const from = (await item.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2 + 20, { steps: 4 });
    await page.mouse.move(free.x + x, free.y + y, { steps: 8 });
    await page.mouse.up();
    await expect(palette.getByRole("group", { name: t("pipeline.groupDocument") })).toBeHidden();
  };
  await drop(t("pipeline.note"), 40, free.height - 250);
  await panel.getByRole("textbox", { name: t("pipeline.noteText") }).fill("Archivo mensual");
  await drop(t("pipeline.markdown"), free.width - 300, 80); // under where its own menu was
  await panel.getByRole("textbox", { name: t("pipeline.markdownText") }).fill("## Origen\n\n- ventas.csv");
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await expect(canvas.getByRole("heading", { name: "Origen", exact: true })).toBeVisible(); // drawn with its format
  await expect.poll(async () => (await read()).presentation.annotations.map((item) => item.type))
    .toEqual(["comment", "note", "markdown"]);

  // resize the note with its handle
  await node("Archivo mensual").click();
  const before = (await read()).presentation.annotations[1].size!;
  const corner = node("Archivo mensual").locator(".react-flow__resize-control.handle.bottom.right");
  const at = (await corner.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 80, at.y + 40, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await read()).presentation.annotations[1].size!.width).toBeGreaterThan(before.width + 40);

  // drag the note into the group: it goes with the group from then on
  const frame = node("Carga");
  const inside = (await frame.boundingBox())!;
  const note = (await node("Archivo mensual").boundingBox())!;
  await page.mouse.move(note.x + 30, note.y + 20);
  await page.mouse.down();
  // what matters is where its middle is left: in the middle of the group
  await page.mouse.move(
    inside.x + inside.width / 2 - note.width / 2 + 30,
    inside.y + inside.height / 2 - note.height / 2 + 20,
    { steps: 10 },
  );
  await page.mouse.up();
  await expect.poll(async () => (await read()).presentation.groups[0]).toHaveProperty("annotations");
  await expectAccessible(page, "a documented workflow");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-open.png` });

  // drag the group by its frame: everything in it moves, and nothing that runs changes
  const definition = (await read()).definition;
  const positions = (await read()).presentation.positions;
  const box = (await frame.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 42, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => Object.values((await read()).presentation.positions)[0].x)
    .toBeGreaterThan(Object.values(positions)[0].x + 20);
  expect((await read()).definition).toEqual(definition);
  const moved = await read();

  // one drag, one step back: the toolbar and the keyboard
  await undo.click();
  await expect.poll(async () => (await read()).presentation.positions).toEqual(positions);
  await expect(redo).toBeEnabled();
  await page.keyboard.press("Control+y");
  await expect.poll(async () => (await read()).presentation.positions).toEqual(moved.presentation.positions);

  // copy and paste a step, duplicate, and undo both
  await node(unique).click();
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await expect(node(unique)).toHaveCount(2);
  await page.keyboard.press("Control+d");
  await expect(node(unique)).toHaveCount(3);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(node(unique)).toHaveCount(1);

  // collapsed: the members hide, and the frame says how many
  await page.getByRole("button", { name: t("pipeline.collapseGroup", { name: "Carga" }) }).click();
  await expect(node(unique)).toBeHidden();
  await expect(node("Carga")).toContainText(t("pipeline.items", { count: 3 }));
  await expect(edges).toHaveCount(1); // the one that leaves the group, drawn from it
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-collapsed.png` });
  await expectAccessible(page, "a collapsed group");

  // saved, closed and opened again: the same groups, notes, sizes and places
  const kept = await read();
  await save(page, t);
  await page.getByRole("banner").getByRole("button", { name: t("topbar.home"), exact: true }).click();
  await page.getByRole("table").getByRole("button", { name, exact: true }).click();
  await page.getByRole("dialog", { name: t("modulePicker.title") }).getByRole("button", { name: t("modulePicker.open") }).click();
  await expect(node("Carga")).toBeVisible();
  await expect(node(unique)).toBeHidden();
  expect((await read()).presentation).toEqual(kept.presentation);
  await page.getByRole("button", { name: t("pipeline.expandGroup", { name: "Carga" }) }).click();
  await expect(node(unique)).toBeVisible();
  await expect(node("Archivo mensual")).toBeVisible();
});
