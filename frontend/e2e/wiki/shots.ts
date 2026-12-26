import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Locator } from "@playwright/test";

import { expect, test as base } from "../fixtures";

const WIKI = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "wiki");
/** At twice the size a letter reads the same with it as with 0.8, and the pictures weigh a fifth less. */
const QUALITY = 0.6;

/** What a picture says of where files are: never where they are on the computer that takes it. */
const FOLDER = {
  path: "D:\\Shop\\Reports", parent: "D:\\Shop", is_project: false, files: [], truncated: false, roots: ["C:\\", "D:\\"], shortcuts: [],
  entries: ["2025", "2026"].map((name) => ({ name, path: `D:\\Shop\\Reports\\${name}`, is_project: false })), default_projects_dir: "D:\\Shop",
};

interface Fixtures {
  /** The module of the guide: the name of the file, ``<module id>.shots.ts``. */
  module: string;
  /** Opens the example project of the module, with the module on screen. */
  example: () => Promise<void>;
  /** Writes what is on screen, or a part of it, as the picture ``name`` of the guide in this language and theme. */
  picture: (name: string, part?: Locator) => Promise<void>;
}

export const test = base.extend<Fixtures>({
  module: async ({}, use, testInfo) => use(basename(testInfo.file, ".shots.ts")),
  example: async ({ api, page, module, t }, use) =>
    use(async () => {
      await api("POST", "/projects/example", { module, language: t.language, discard: true });
      await page.route("**/api/fs/folders*", (route) => route.fulfill({ json: FOLDER }));
      await page.goto(`/m/${module}`);
    }),
  picture: async ({ page, context, module, t, colorScheme }, use) =>
    use(async (name, part) => {
      const png = await (part ?? page).screenshot({ animations: "disabled", caret: "hide" });
      // the browser has the encoder: a page of its own, so that the one on screen stays as it is
      const encoder = await context.newPage();
      const webp = await encoder.evaluate(async ([data, quality]) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height);
        canvas.getContext("2d")!.drawImage(image, 0, 0);
        const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality })).arrayBuffer());
        return btoa(bytes.reduce((text, byte) => text + String.fromCharCode(byte), ""));
      }, [png.toString("base64"), QUALITY] as const);
      await encoder.close();
      const folder = join(WIKI, module, "images", t.language);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `${name}-${colorScheme}.webp`), Buffer.from(webp, "base64"));
    }),
});

export { expect };
