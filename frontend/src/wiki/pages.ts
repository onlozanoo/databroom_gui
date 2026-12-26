/**
 * The guides of the modules: the same files that are read on GitHub (docs/wiki/README.md says how one is written). A
 * module has a guide when there is a folder with its id; nothing here knows which modules there are.
 */
import type { Language } from "../i18n";

/** ``wiki.json``: the order of the pages, and the examples that they open. */
export interface Wiki {
  /** The page for who starts from nothing. */
  start: string;
  sections: { title: Record<Language, string>; pages: string[] }[];
  /** By the name that the pages give them. ``section`` and ``id``: what the example project has in its manifest;
   *  ``state``: what its module is opened with, to show it. */
  examples: Record<string, { section: "workflows" | "datasets"; id: string; state?: unknown }>;
  /** Where each thing on screen is explained (``page.md#part``), by the name its «?» has (``HelpLink``). */
  topics?: Record<string, string>;
}

export interface Page {
  /** The name of its file, without ``.md``. */
  id: string;
  title: string;
  text: string;
}

export interface Place {
  page: string;
  /** A part of the page (``<a id="..."></a>``). */
  anchor?: string;
}

/** The page of the index, which GitHub shows with the folder. */
export const INDEX = "README";

const WIKIS = import.meta.glob<Wiki>("../../../docs/wiki/*/wiki.json", { eager: true, import: "default" });
const PAGES = import.meta.glob<string>("../../../docs/wiki/*/*/*.md", { query: "?raw", import: "default" });
const IMAGES = import.meta.glob<string>("../../../docs/wiki/*/images/*/*.webp", { eager: true, query: "?url", import: "default" });

const inDocs = (path: string) => `../../../docs/wiki/${path}`;

export const wikiOf = (module: string | undefined): Wiki | undefined => WIKIS[inDocs(`${module}/wiki.json`)];

/** The pages of a guide, in their order. */
export const orderOf = (wiki: Wiki): string[] => [INDEX, ...wiki.sections.flatMap((section) => section.pages)];

/** Every page of a guide in a language, by its id: they are small, and their titles make the index. */
export async function readPages(module: string, language: Language): Promise<Record<string, Page>> {
  const wiki = wikiOf(module);
  if (!wiki) return {};
  const pages = await Promise.all(orderOf(wiki).map(async (id): Promise<Page> => {
    const text = await PAGES[inDocs(`${module}/${language}/${id}.md`)]();
    return { id, text, title: /^# +(.+)$/m.exec(text)?.[1] ?? id };
  }));
  return Object.fromEntries(pages.map((page) => [page.id, page]));
}

/** The picture a page names (``../images/<language>/<name>-light.webp``), in the theme in use. */
export function imageOf(module: string, name: string, theme: "light" | "dark"): string | undefined {
  const path = name.replace(/^\.\.\//, `${module}/`);
  return IMAGES[inDocs(path.replace(/-light(\.\w+)$/, `-${theme}$1`))] ?? IMAGES[inDocs(path)];
}

/** Where a link of a page goes inside its guide; null: out of it. */
export function placeOf(href: string, from: string): Place | null {
  const match = /^(?:([\w-]+)\.md)?(?:#([\w-]+))?$/.exec(href);
  return match && href ? { page: match[1] ?? from, anchor: match[2] } : null;
}

/** Where the guide of a module explains one of its topics. */
export function topicOf(module: string | undefined, topic: string): Place | null {
  const href = wikiOf(module)?.topics?.[topic];
  return href ? placeOf(href, INDEX) : null;
}

/** The address of a page on its own. */
export const addressOf = (module: string, { page, anchor }: Place): string =>
  `/guide/${module}${page === INDEX ? "" : `/${page}`}${anchor ? `#${anchor}` : ""}`;
