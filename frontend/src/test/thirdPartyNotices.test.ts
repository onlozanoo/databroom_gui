import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { libraryFolders, notices } from "../../thirdPartyNotices.ts";

let modules = "";

/** A library in ``node_modules``, with its licence if it is published with it. */
function library(name: string, text?: string, file = "LICENSE") {
  const folder = join(modules, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version: "1.2.3", license: "MIT" }));
  if (text) writeFileSync(join(folder, file), text);
  return folder;
}

beforeEach(() => {
  modules = join(mkdtempSync(join(tmpdir(), "notices-")), "node_modules");
});
afterEach(() => rmSync(join(modules, ".."), { recursive: true, force: true }));

describe("libraryFolders", () => {
  it("finds the library of each module, once, also inside another one and those of the bundler", () => {
    const own = join(modules, "react");
    const inside = join(modules, "@scope", "one", "node_modules", "two");
    const ids = [
      join(own, "index.js"),
      `\0${join(own, "cjs", "react.js")}?commonjs-module`,
      join(inside, "a.css"),
      "\0vite/preload-helper.js",
      join(modules, "..", "src", "main.tsx"),
      "\0of-a-plugin",
    ];
    expect(libraryFolders(ids, modules)).toEqual([own, inside, join(modules, "vite")]);
  });
});

describe("notices", () => {
  it("has the text of each licence, with the libraries that share it together", () => {
    const text = notices([library("b", "Copyright B"), library("a", "Copyright A\r\nand others", "licence.md"), library("@c/c", "Copyright B")]);
    expect(text).toContain("@c/c 1.2.3 (MIT)\nb 1.2.3 (MIT)\n\nCopyright B\n");
    expect(text).toContain("a 1.2.3 (MIT)\n\nCopyright A\nand others\n");
    expect(text.match(/Copyright B/g)).toHaveLength(1);
  });

  it("leaves out the licences of what is only used to build", () => {
    const vite = library("vite", "Copyright Vite\n\n# Licenses of bundled dependencies\nCopyright other", "LICENSE.md");
    expect(notices([vite])).toContain("Copyright Vite");
    expect(notices([vite])).not.toContain("Copyright other");
  });

  it("takes the licence of the same project when a library has none, and stops when there is nothing", () => {
    library("react", "Copyright React");
    expect(notices([library("react-compiler-runtime")])).toContain("react-compiler-runtime 1.2.3 (MIT)\n\nCopyright React");
    expect(() => notices([library("unknown")])).toThrow("unknown has no licence file");
  });
});
