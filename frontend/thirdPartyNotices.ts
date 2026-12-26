import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";

import type { Plugin } from "vite";

/** The file of the compiled app with the copyright notices of the libraries that are in it. */
export const NOTICES_FILE = "third-party-notices.txt";

/** Libraries published without their licence, and the one of the same project that has it. */
const LICENSED_AS: Record<string, string> = { "react-compiler-runtime": "react" };
/** Vite's file goes on with the licences of what it uses to build, which is not in the page. */
const ONLY_TO_BUILD = "\n# Licenses of bundled dependencies";

const FOLDER = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/?]+)/;

/** The folders of the libraries that some modules are from. The bundler adds a few lines of its own, in modules that
 * are in no file (``\0vite/preload-helper.js``). */
export function libraryFolders(moduleIds: Iterable<string>, modules: string): string[] {
  const folders = new Set<string>();
  for (const id of moduleIds) {
    const own = /^\0(vite|rolldown)\//.exec(id);
    const folder = own ? join(modules, own[1]) : FOLDER.exec(id.replace(/^\0/, ""))?.[1];
    if (folder) folders.add(folder.replace(/[\\/]/g, sep));
  }
  return [...folders];
}

function licenseOf(folder: string, name: string): string {
  const file = readdirSync(folder).find((item) => /^(licen[sc]e|copying)/i.test(item));
  if (file) return readFileSync(join(folder, file), "utf8").replace(/\r\n/g, "\n").split(ONLY_TO_BUILD)[0].trim();
  const other = LICENSED_AS[name];
  if (other) return licenseOf(join(dirname(folder), other), other);
  throw new Error(`${name} has no licence file: say in LICENSED_AS (thirdPartyNotices.ts) which library has its own`);
}

/** The notices of some libraries, by their folders. Those with the same text go together. */
export function notices(folders: string[]): string {
  const texts = new Map<string, Set<string>>();
  for (const folder of folders) {
    const { name, version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    const text = licenseOf(folder, name);
    texts.set(text, (texts.get(text) ?? new Set()).add(`${name} ${version} (${license})`));
  }
  const parts = [...texts].map(([text, names]) => `${[...names].sort().join("\n")}\n\n${text}\n`).sort();
  const line = `\n${"-".repeat(80)}\n\n`;
  return ["The page of Databroom GUI includes these libraries and fonts, each under its own licence.\n", ...parts].join(line);
}

/** Writes the notices of what the build puts in the page, so the file is never behind it. A library without a licence
 * stops the build. */
export function thirdPartyNoticesPlugin(): Plugin {
  let root = "";
  return {
    name: "databroom-third-party-notices",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    generateBundle(_options, bundle) {
      // those of the chunks too: what the bundler adds of its own is only there
      const inChunks = Object.values(bundle).flatMap((item) => (item.type === "chunk" ? Object.keys(item.modules) : []));
      const folders = libraryFolders([...this.getModuleIds(), ...inChunks], join(root, "node_modules"));
      this.emitFile({ type: "asset", fileName: NOTICES_FILE, source: notices(folders) });
    },
  };
}
