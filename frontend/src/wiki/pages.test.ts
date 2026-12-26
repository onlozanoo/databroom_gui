import { describe, expect, it } from "vitest";

import en from "../i18n/locales/en";
import es from "../i18n/locales/es";
import { MODULES } from "../modules/registry";
import { imageOf, INDEX, orderOf, placeOf, type Wiki } from "./pages";

/** What every guide of docs/wiki keeps (docs/wiki/README.md): the tests find the guides there are by themselves. */
const LANGUAGES = { en, es };
type Language = keyof typeof LANGUAGES;

const inDocs = <T>(files: Record<string, T>) =>
  Object.fromEntries(Object.entries(files).map(([path, file]) => [path.replace("../../../docs/wiki/", ""), file]));
const WIKIS = inDocs(import.meta.glob<Wiki>("../../../docs/wiki/*/wiki.json", { eager: true, import: "default" }));
const PAGES = inDocs(import.meta.glob<string>("../../../docs/wiki/*/*/*.md", { eager: true, query: "?raw", import: "default" }));
const IMAGES = Object.keys(inDocs(import.meta.glob("../../../docs/wiki/*/images/**/*")));
const SOURCES = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], { eager: true, query: "?raw", import: "default" });
const modules = Object.keys(WIKIS).map((path) => path.split("/")[0]);

const pagesOf = (module: string, language: string) =>
  Object.fromEntries(Object.entries(PAGES).flatMap(([path, text]) => {
    const [of, where, file] = path.split("/");
    return of === module && where === language ? [[file.replace(/\.md$/, ""), text]] : [];
  }));
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]);
/** What is said, without the code: `x` can be anything. */
const prose = (text: string) => text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "``");
const anchorsOf = (text: string) => all(text, /<a id="([\w-]+)"><\/a>/g);
const linksOf = (text: string) => all(prose(text), /(?<!!)\[[^\]]*\]\(([^)]*)\)/g);
const imagesOf = (text: string) => all(prose(text), /!\[[^\]]*\]\(([^)]*)\)/g);

const textsOf = (node: unknown): string[] => (typeof node === "string" ? [node] : Object.values(node as object).flatMap(textsOf));
/** Whether a text is of the interface, also one that says a value (``Input “{{port}}”``). */
function ofInterface(language: Language) {
  const texts = textsOf(LANGUAGES[language]);
  const plain = new Set(texts);
  const filled = texts.filter((text) => /\p{L}{3}/u.test(text.replace(/\{\{\w+\}\}/g, "")) && text.includes("{{"))
    .map((text) => new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\{\w+\}\}/g, ".+")}$`));
  return (text: string) => plain.has(text) || filled.some((pattern) => pattern.test(text));
}

/** What a page has that is not what the rules say. ``pages``: those of its guide in its language. */
function faults(module: string, language: Language, id: string, pages: Record<string, string>): string[] {
  const text = pages[id];
  const known = ofInterface(language);
  const found: string[] = [];
  if (!/^# \S.*\r?\n/.test(text)) found.push("it does not start with its title");
  for (const bold of all(prose(text), /\*\*(.+?)\*\*/g)) if (!known(bold)) found.push(`not in the interface: ${bold}`);
  for (const link of linksOf(text)) {
    if (link.startsWith("https://")) continue;
    const place = placeOf(link, id);
    if (!place || !(place.page in pages)) found.push(`a link to nowhere: ${link}`);
    else if (place.anchor && !anchorsOf(pages[place.page]).includes(place.anchor)) found.push(`no such part: ${link}`);
  }
  for (const image of imagesOf(text)) {
    if (!new RegExp(`^\\.\\./images/${language}/[\\w-]+-light\\.webp$`).test(image)) found.push(`not a light picture in ${language}: ${image}`);
    for (const theme of ["light", "dark"]) {
      if (!IMAGES.includes(image.replace("..", module).replace("-light.", `-${theme}.`))) found.push(`no ${theme} picture: ${image}`);
    }
  }
  if (/!\[\s*\]/.test(text)) found.push("a picture without a description");
  const blocks = text.trim().split(/\r?\n\s*\r?\n/);
  blocks.forEach((block, at) => {
    if (!/<[a-z!/]/i.test(prose(block))) return;
    if (/^<a id="[\w-]+"><\/a>$/.test(block)) {
      if (!/^#{2,3} /.test(blocks[at + 1] ?? "")) found.push(`an anchor that is not of a heading: ${block}`);
    } else if (/^<!-- result: [\w-]+\/\w+ -->$/.test(block)) {
      if (!blocks[at + 1]?.startsWith("|")) found.push(`a result without its table: ${block}`);
    } else if (!/^<!-- example(: [\w-]+)? -->$/.test(block)) found.push(`HTML that is not shown: ${block}`);
  });
  for (const example of all(text, /<!-- (?:example|result): ([\w-]+)/g)) {
    if (!(example in WIKIS[`${module}/wiki.json`].examples)) found.push(`no such example: ${example}`);
  }
  const anchors = anchorsOf(text);
  if (new Set(anchors).size < anchors.length) found.push("two parts with the same name");
  return found;
}

describe.each(modules)("the guide of %s", (module) => {
  const wiki = WIKIS[`${module}/wiki.json`];

  it("is of a module, and has every page in its order", () => {
    expect(MODULES.map((item) => item.id)).toContain(module);
    const order = orderOf(wiki);
    expect(new Set(order).size).toBe(order.length);
    expect(order).toContain(wiki.start);
    for (const language of Object.keys(LANGUAGES)) {
      expect(Object.keys(pagesOf(module, language)).sort(), language).toEqual([...order].sort());
      for (const section of wiki.sections) expect(section.title[language as Language], language).toBeTruthy();
    }
  });

  it("has the same parts, examples and pictures in both languages", () => {
    const shape = (language: string) => Object.fromEntries(Object.entries(pagesOf(module, language)).map(([id, text]) => [id, {
      parts: anchorsOf(text),
      headings: all(text, /^(#+) /gm),
      examples: all(text, /<!-- example(:? ?[\w-]*) -->/g),
      results: all(text, /<!-- result: ([\w-]+)\//g),
      pictures: imagesOf(text).map((image) => image.replace(`/${language}/`, "/")),
      links: linksOf(text),
      operations: all(text, /\*[^*\n]+\* \(`(\w+)`\)/g),
    }]));
    expect(shape("es")).toEqual(shape("en"));
  });

  it.each(Object.keys(LANGUAGES) as Language[])("keeps the rules of writing (%s)", (language) => {
    const pages = pagesOf(module, language);
    expect(Object.keys(pages).flatMap((id) => faults(module, language, id, pages).map((fault) => `${id}: ${fault}`))).toEqual([]);
  });

  it("has no picture that no page shows", () => {
    const shown = Object.keys(LANGUAGES).flatMap((language) => Object.values(pagesOf(module, language)).flatMap(imagesOf))
      .flatMap((image) => ["light", "dark"].map((theme) => image.replace("..", module).replace("-light.", `-${theme}.`)));
    expect(IMAGES.filter((image) => image.startsWith(`${module}/`)).sort()).toEqual([...new Set(shown)].sort());
  });

  it.each(Object.keys(LANGUAGES))("has where each of its topics says (%s)", (language) => {
    const pages = pagesOf(module, language);
    const lost = Object.entries(wiki.topics ?? {}).filter(([, href]) => {
      const place = placeOf(href, INDEX);
      return !place || !(place.page in pages) || (place.anchor && !anchorsOf(pages[place.page]).includes(place.anchor));
    });
    expect(lost).toEqual([]);
  });

  it("gives the picture of the theme in use", () => {
    for (const image of Object.values(pagesOf(module, "en")).flatMap(imagesOf)) {
      expect(imageOf(module, image, "light")).toContain("-light");
      expect(imageOf(module, image, "dark")).toContain("-dark");
    }
  });
});

it("every «?» of the app is of some guide", () => {
  const asked = Object.values(SOURCES).flatMap((source) => all(source, /<HelpLink topic="([^"]+)"/g));
  const explained = Object.values(WIKIS).flatMap((wiki) => Object.keys(wiki.topics ?? {}));
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((topic) => !explained.includes(topic))).toEqual([]);
});

describe("the rules of writing", () => {
  const check = (text: string) => faults(modules[0], "en", "page", { page: `# Page\n\n${text}`, other: '# Other\n\n<a id="part"></a>\n\n## Part' });

  it("find what a page says wrong", () => {
    expect(check("Press **Run**, or **Input “left”**. See [it](other.md#part), [this](#x) and `**code**`.")).toEqual(["no such part: #x"]);
    expect(check("Press **Launch**.")).toEqual(["not in the interface: Launch"]);
    expect(check("It ends with a button.\n\n<!-- example -->\n")).toEqual([]);
    expect(check("[a](missing.md) [b](../../x.md) [c](http://x.org) [d](https://x.org) [e](other.md)")).toEqual(
      ["a link to nowhere: missing.md", "a link to nowhere: ../../x.md", "a link to nowhere: http://x.org"]);
    expect(check("![](../images/es/x-light.webp)")).toEqual([
      "not a light picture in en: ../images/es/x-light.webp", "no light picture: ../images/es/x-light.webp",
      "no dark picture: ../images/es/x-light.webp", "a picture without a description"]);
    expect(check("<b>x</b>\n\n<a id=\"y\"></a>\n\nText\n\n<!-- example: nope -->\n\n<!-- result: nope/x -->\n\nText")).toEqual([
      "HTML that is not shown: <b>x</b>", "an anchor that is not of a heading: <a id=\"y\"></a>",
      "a result without its table: <!-- result: nope/x -->", "no such example: nope", "no such example: nope"]);
  });

  it("say where a link goes", () => {
    expect(placeOf("other.md#part", "page")).toEqual({ page: "other", anchor: "part" });
    expect(placeOf("#part", "page")).toEqual({ page: "page", anchor: "part" });
    expect(placeOf("README.md", "page")).toEqual({ page: INDEX, anchor: undefined });
    for (const out of ["", "https://x.org", "../README.md", "other.html"]) expect(placeOf(out, "page")).toBeNull();
  });
});
