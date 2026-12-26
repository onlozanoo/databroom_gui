import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expectAccessible } from "../a11y";
import { expect, newProject, test } from "../fixtures";

/** How any guide is read. The guides are those of docs/wiki; what each one says is of its own journey. */
const WIKI = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "wiki");
const guides = readdirSync(WIKI, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name: module }) => {
  const wiki = JSON.parse(readFileSync(join(WIKI, module, "wiki.json"), "utf-8")) as { start: string; sections: { pages: string[] }[] };
  return { module, start: wiki.start, pages: ["README", ...wiki.sections.flatMap((section) => section.pages)] };
});
const textOf = (module: string, language: string, page: string) => readFileSync(join(WIKI, module, language, `${page}.md`), "utf-8");
const titleOf = (text: string) => /^# (.+)$/m.exec(text)![1].trim();

for (const { module, start, pages } of guides) {
  test(`the guide of ${module} on its own: every page, without a project`, async ({ page, t, colorScheme }) => {
    await page.goto("/");
    await page.getByRole("link", { name: t("guide.title"), exact: true }).click();
    await expectAccessible(page, "the guides");
    await page.locator(`a[href="/guide/${module}/${start}"]`).click();
    for (const id of pages) {
      const text = textOf(module, t.language, id);
      const contents = page.getByRole("navigation", { name: t("guide.contents") });
      await contents.getByRole("link", { name: titleOf(text), exact: true }).click();
      const article = page.getByRole("article", { name: titleOf(text), exact: true });
      await expect(article.getByRole("heading", { level: 1 })).toHaveText(titleOf(text));
      await expect(contents.locator("a[aria-current=page]")).toHaveText(titleOf(text));
      expect(await page.evaluate(() => window.scrollY)).toBe(0); // each page from its top
      for (const image of await article.locator("img").all()) {
        await image.scrollIntoViewIfNeeded();
        await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
        expect(await image.getAttribute("src")).toContain(`-${colorScheme}`);
      }
      await expectAccessible(page, `${module}: ${id}`);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-page-${id}.png` });
    }
  });

  test(`the guide of ${module} beside it: with the keyboard, and in another tab`, async ({ page, t, api, server, context }) => {
    await newProject(page, api, server, `Guía ${module} ${test.info().project.name}`, module);
    const button = page.getByRole("banner").getByRole("button", { name: t("guide.title"), exact: true });
    await button.focus();
    await page.keyboard.press("Enter");
    const panel = page.locator("#guide-panel");
    const text = textOf(module, t.language, start);
    await panel.getByRole("button", { name: t("guide.contents") }).focus();
    await page.keyboard.press("Enter");
    await expectAccessible(page, `${module}: the contents beside`);
    await panel.getByRole("link", { name: titleOf(text), exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("article", { name: titleOf(text) })).toBeFocused();

    // looking for the last part of that page, by its words
    const [, part, heading] = [.../<a id="([\w-]+)"><\/a>\s+## ([^\r\n]+)(?![\s\S]*<a id=)/.exec(text)!];
    await panel.getByRole("button", { name: t("guide.contents") }).click();
    await panel.getByRole("searchbox", { name: t("guide.search") }).fill(heading.toUpperCase());
    await expectAccessible(page, `${module}: what was found`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-search.png` });
    await panel.locator(`a[href="/guide/${module}/${start}#${part}"]`).focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("heading", { name: heading, exact: true })).toBeFocused();
    await expect(panel.getByRole("heading", { name: heading, exact: true })).toBeInViewport();
    await expectAccessible(page, `${module}: the guide beside`);

    const main = page.getByRole("main");
    const before = (await main.boundingBox())!.width;
    await page.getByRole("separator", { name: t("guide.resize") }).focus();
    await page.keyboard.press("End");
    // the widest: up to 40 % of the window, and the module takes the rest
    await expect.poll(async () => (await main.boundingBox())!.width).toBeLessThan(before);
    expect((await panel.boundingBox())!.width).toBeLessThanOrEqual(1280 * 0.4);
    await expectAccessible(page, `${module}: the guide at its widest`);
    await page.keyboard.press("Home");

    const [tab] = await Promise.all([context.waitForEvent("page"), panel.getByRole("link", { name: t("guide.newTab") }).click()]);
    await expect(tab.getByRole("article", { name: titleOf(text) })).toBeVisible();
    expect(new URL(tab.url()).pathname).toBe(`/guide/${module}/${start}`);
    // a part of the page, by its address
    await tab.goto(`${server.url}/guide/${module}/${start}#${part}`);
    await expect(tab.getByRole("heading", { name: heading, exact: true })).toBeInViewport();
    await tab.close();

    await panel.getByRole("article").focus();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(button).toBeFocused();
    await page.reload();
    await expect(button).toHaveAttribute("aria-expanded", "false"); // as it was left
  });
}
