import { describe, expect, it } from "vitest";

import { MODULES } from "./registry";

/**
 * The internal module contract (docs/modules.md): a module never imports another module, and nothing outside the
 * modules reaches into one; the shell knows them only through ``registry`` and the ``ModuleDefinition`` of ``types``.
 * Tests may render the whole app, so only source files are checked.
 */

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;
const CONTRACT = ["/src/modules/registry", "/src/modules/types"];
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

/** ``target`` relative to the folder of ``file``, without its extension (``/src/a/b``). */
function resolve(file: string, target: string): string | null {
  if (!target.startsWith(".")) return null; // a package
  const parts = file.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/").replace(/\.(tsx?|css)$/, "").replace(/\/index$/, "");
}

/** The module a path belongs to (``/src/modules/<id>/...``), or null. */
function moduleOf(path: string): string | null {
  const match = path.match(/^\/src\/modules\/([^/]+)\//);
  return match ? match[1] : null;
}

/** What breaks the contract in ``files`` (path -> text), as ``file -> imported path``. */
function violations(files: Record<string, string>): string[] {
  const found: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    if (/\.test\.tsx?$/.test(file)) continue;
    const own = moduleOf(file);
    for (const match of text.matchAll(SPECIFIER)) {
      const target = resolve(file, match[1]);
      if (target === null || !target.startsWith("/src/modules/")) continue;
      const other = moduleOf(`${target}/`);
      let allowed;
      if (file === "/src/modules/registry.ts") allowed = /^\/src\/modules\/[^/]+$/.test(target); // each module's index
      else if (own === null) allowed = CONTRACT.includes(target); // the shell and the rest: the registry and the contract
      else allowed = other === own || target === "/src/modules/types"; // a module: itself and the contract
      if (!allowed) found.push(`${file} -> ${target}`);
    }
  }
  return found;
}

describe("module contract", () => {
  it("no module imports another and nothing reaches into a module", () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(50);
    expect(violations(SOURCES)).toEqual([]);
  });

  it("finds what breaks it", () => {
    expect(violations({
      "/src/shell/Bar.tsx": 'import { a } from "../modules/code/CodeModule";\nimport { MODULES } from "../modules/registry";',
      "/src/modules/code/X.tsx": 'import { b } from "../data-cleaning/history";\nimport type { ModuleDefinition } from "../types";',
      "/src/modules/code/Y.tsx": 'import { c } from "./CodeModule";\nconst lazy = import("../registry");',
      "/src/workspace/Z.test.tsx": 'import { d } from "../modules/data-cleaning/history";',
      "/src/modules/registry.ts": 'import { codeModule } from "./code";\nimport { e } from "./code/CodeModule";',
    })).toEqual([
      "/src/shell/Bar.tsx -> /src/modules/code/CodeModule",
      "/src/modules/code/X.tsx -> /src/modules/data-cleaning/history",
      "/src/modules/code/Y.tsx -> /src/modules/registry",
      "/src/modules/registry.ts -> /src/modules/code/CodeModule",
    ]);
  });

  it("only the canvas of the Pipeline Builder and its adapter know the graph library", () => {
    const users = Object.entries(SOURCES)
      .filter(([file, text]) => !/\.test\.tsx?$/.test(file) && /["']@xyflow\//.test(text))
      .map(([file]) => file);
    expect(users.sort()).toEqual([
      "/src/modules/pipeline-builder/Canvas.tsx",
      "/src/modules/pipeline-builder/CanvasNodes.tsx",
      "/src/modules/pipeline-builder/graphAdapter.ts",
    ]);
  });

  it("every module folder is registered under its own id and opens at /m/<id>", () => {
    const folders = [...new Set(Object.keys(SOURCES).map((path) => moduleOf(path)).filter(Boolean))].sort();
    expect(MODULES.map((module) => module.id).sort()).toEqual(folders);
    for (const module of MODULES) {
      expect(SOURCES[`/src/modules/${module.id}/index.ts`]).toContain("ModuleDefinition");
    }
  });
});
