import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { expectAccessible } from "../a11y";
import { expect, test } from "../fixtures";
import { save } from "../steps";
import { number } from "../texts";

/** What the quick start tells the reader to type and to look for, in each language. */
const WORDS = {
  en: {
    sales: "sales", customers: "customers", amount: "amount > 0", customer: "customer", city: "city",
    result: "sales_by_city", workflow: "My first workflow", example: "Sales by city",
    find: { drop_duplicates: "duplicates", filter_rows: "filter", value_counts: "frequencies" },
  },
  es: {
    sales: "ventas", customers: "clientes", amount: "importe > 0", customer: "cliente", city: "ciudad",
    result: "ventas_por_ciudad", workflow: "Mi primer workflow", example: "Ventas por ciudad",
    find: { drop_duplicates: "duplicados", filter_rows: "filtrar", value_counts: "frecuencias" },
  },
};

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
};

test("the quick start, as it is written: from an empty app to a saved result, with the guide beside", async ({ page, t, api, server, operation }) => {
  test.setTimeout(150_000);
  const words = WORDS[t.language];
  const out = join(server.dir, `out-${test.info().project.name}`);
  mkdirSync(out, { recursive: true });
  await api("POST", "/projects", { parent: server.projects, name: `Vacío ${test.info().project.name}`, discard: true });
  await page.goto("/m/pipeline-builder");

  // a module with nothing yet offers its guide, and the guide the example project
  await expectAccessible(page, "a module with nothing yet");
  await shot(page, "0-empty");
  await page.getByRole("button", { name: t("guide.start") }).click();
  const guide = page.getByRole("region", { name: t("guide.of", { module: t("modules.pipelineBuilder.title") }) });
  const part = (id: string) => guide.locator(`[id="${id}"]`);
  await expect(guide.getByRole("article")).toBeVisible();
  await guide.getByRole("button", { name: t("guide.openProject") }).first().click();
  await expect(guide.getByText(t("guide.projectIsOpen"))).toBeVisible();
  await expect(page.getByRole("combobox", { name: t("pipeline.workflow") })).toContainText(words.example);
  await expectAccessible(page, "the guide beside the canvas");
  await shot(page, "1-example");

  // 2. a workflow
  await page.getByRole("button", { name: t("pipeline.new"), exact: true }).click();
  const create = page.getByRole("dialog", { name: t("pipeline.newTitle") });
  await create.getByRole("textbox", { name: t("pipeline.name") }).fill(words.workflow);
  await create.getByRole("button", { name: t("pipeline.create") }).click();

  const palette = page.getByRole("region", { name: t("pipeline.palette") });
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  const results = page.getByRole("region", { name: t("pipeline.resultsPanel"), exact: true });
  const boxes = page.locator(".react-flow__node-step");
  const node = (title: string) => boxes.filter({ hasText: title });
  /** What is added is selected and all of it in sight, wherever the canvas was. */
  const added = async () => {
    await expect(page.locator(".react-flow__node-step.selected")).toBeInViewport({ ratio: 0.99 });
    expect(await panel.evaluate((element) => element.scrollTop)).toBe(0);
  };
  const pickFrom = async (family: string, entry: string) => {
    await palette.getByRole("button", { name: t(`pipeline.group${family}`), exact: true }).click();
    await palette.getByRole("group", { name: t(`pipeline.group${family}`) }).getByRole("button", { name: entry, exact: true }).click();
    await added();
  };
  const find = async (name: keyof typeof words.find) => {
    await palette.getByRole("searchbox", { name: t("pipeline.search") }).fill(words.find[name]);
    await palette.getByRole("button", { name: await operation(name), exact: true }).click();
    await added();
  };
  /** What goes into the node just added, in the panel. */
  const feed = (from: string, input = t("pipeline.input")) =>
    panel.getByRole("combobox", { name: input, exact: true }).selectOption({ label: from });
  const inputOf = (port: "left" | "right") => t("pipeline.inputFrom", { port: t(`pipeline.port_${port}`) });
  /** From the point under a node to the one over another, with the mouse. */
  const drag = async (from: string, into: string) => {
    const middle = async (locator: ReturnType<typeof node>) => {
      const box = (await locator.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const start = await middle(node(from).locator(".react-flow__handle.source"));
    const end = await middle(node(into).locator(".react-flow__handle.target"));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 5 });
    await page.mouse.move(end.x, end.y, { steps: 5 });
    await page.mouse.up();
  };
  const rows = (title: string, count: number) =>
    expect(node(title)).toContainText(t("pipeline.rowCount", { count, total: number(t, count) }));
  const names = {
    unique: await operation("drop_duplicates"), valid: await operation("filter_rows"), join: await operation("join"),
    count: await operation("value_counts"),
  };

  // 3-5. the sales, without the repeated ones and the impossible one
  await pickFrom("Sources", words.sales);
  await rows(words.sales, 14);
  await shot(page, "2-source");
  await find("drop_duplicates");
  await shot(page, "3-unconnected");
  await feed(words.sales);
  await rows(names.unique, 12);
  await page.getByRole("button", { name: t("pipeline.undo"), exact: true }).click();
  await expect(node(names.unique)).toContainText(t("pipeline.state_unconfigured"));
  await drag(words.sales, names.unique); // the other way
  await rows(names.unique, 12);
  await find("filter_rows");
  await feed(names.unique);
  await panel.getByRole("textbox", { name: "where" }).fill(words.amount);
  await page.keyboard.press("Tab");
  await rows(names.valid, 11);
  await shot(page, "4-filter");

  // 6. the city
  await pickFrom("Sources", words.customers);
  await shot(page, "5-customers");
  await pickFrom("Combine", names.join);
  await shot(page, "6-join");
  await feed(names.valid, inputOf("left"));
  await feed(words.customers, inputOf("right"));
  await panel.getByRole("group", { name: /^on\b/ }).getByRole("checkbox", { name: words.customer }).check();
  await rows(names.join, 11);

  // 7. the count
  await find("value_counts");
  await feed(names.join);
  await panel.getByRole("group", { name: /^columns\b/ }).getByRole("checkbox", { name: words.city }).check();
  await rows(names.count, 3);

  // 8. the result
  await pickFrom("Output", t("pipeline.outputNode"));
  await feed(names.count);
  await panel.getByRole("textbox", { name: t("pipeline.outputName") }).fill(words.result);
  await page.keyboard.press("Tab");
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  await rows(words.result, 3);
  await expect(results.getByRole("row", { name: "Cali 6" })).toBeVisible();
  await expectAccessible(page, "the quick start, finished");
  await shot(page, "8-run");
  // the guide moved on its own: the window did not
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBe(0);

  // 9. to a file
  await results.getByRole("button", { name: t("pipeline.publish") }).click();
  const publish = page.getByRole("dialog", { name: t("pipeline.publishTitle") });
  await publish.getByRole("textbox", { name: t("folders.path") }).fill(out);
  await publish.getByRole("button", { name: t("folders.go"), exact: true }).click();
  await publish.getByRole("button", { name: t("pipeline.publishAction"), exact: true }).click();
  await expect(publish.getByText(t("pipeline.published", { count: 1 }))).toBeVisible();
  expect(readFileSync(join(out, `${words.result}.csv`), "utf-8").trim().split(/\r?\n/)).toEqual([`${words.city},count`, "Cali,6", "Bogotá,3", "Medellín,2"]);
  await page.keyboard.press("Escape");
  await save(page, t);

  // it is the same as the one that was already made, which the page opens
  await part("help").scrollIntoViewIfNeeded();
  await guide.getByRole("button", { name: t("guide.openExample", { name: words.example }) }).click();
  await expect(page.getByRole("combobox", { name: t("pipeline.workflow") })).toContainText(words.example);
  const { manifest } = await api<{ manifest: { workflows: { id: string; name: string }[] } }>("GET", "/project");
  const [mine, example] = await Promise.all([words.workflow, words.example].map(async (name) => {
    const { document } = await api("GET", `/workflows/${manifest.workflows.find((item) => item.name === name)!.id}`);
    return (document.definition.nodes as { kind: string; config: object }[]).map((item) => JSON.stringify([item.kind, item.config])).sort();
  }));
  expect(mine).toEqual(example);
});

test("the «?» of a menu, of what is selected and of a dialog go to where the guide explains it", async ({ page, t, api, context }) => {
  const topics = JSON.parse(readFileSync(new URL("../../../docs/wiki/pipeline-builder/wiki.json", import.meta.url), "utf-8")).topics as Record<string, string>;
  const partOf = (topic: string) => topics[topic].split("#")[1];
  await api("POST", "/projects/example", { module: "pipeline-builder", language: t.language, discard: true });
  await page.goto("/m/pipeline-builder");
  await page.getByRole("combobox", { name: t("pipeline.workflow") }).selectOption("checks");
  const guide = page.locator("#guide-panel");
  const help = (about: string) => page.getByRole("link", { name: t("guide.help", { about }), exact: true });
  const explained = async (topic: string) => {
    await expect(guide.locator(`[id="${partOf(topic)}"]`)).toBeFocused();
    await expect(guide.locator(`[id="${partOf(topic)}"]`)).toBeInViewport();
  };

  const checks = t("pipeline.groupValidate");
  await page.getByRole("button", { name: checks, exact: true }).click();
  await expectAccessible(page, "a menu with its «?»");
  await shot(page, "help-menu");
  await help(checks).click();
  await explained("menu.validation");

  await page.locator('.react-flow__node[data-id="ready"]').click();
  const panel = page.getByRole("region", { name: t("pipeline.panel") });
  await expectAccessible(page, "the panel with its «?»");
  await panel.getByRole("link", { name: new RegExp(`^${t("guide.help", { about: "" })}`) }).click();
  await explained("node.assert");
  await shot(page, "help-node");

  await page.getByRole("button", { name: new RegExp(`^${t("parameters.title")}`) }).click();
  const dialog = page.getByRole("dialog", { name: t("parameters.title") });
  await expectAccessible(page, "a dialog with its «?»");
  await shot(page, "help-dialog");
  const [tab] = await Promise.all([context.waitForEvent("page"),
    dialog.getByRole("link", { name: t("guide.helpApart", { about: t("parameters.title") }), exact: true }).click()]);
  await expect(tab.locator(`[id="${partOf("dialog.parameters")}"]`)).toBeInViewport();
  await expect(dialog).toBeVisible(); // as it was
});
