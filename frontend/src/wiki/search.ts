/** Looking for words in the pages of a guide. */
import type { Page } from "./pages";

/** A page is looked at by its parts: what is found is where it is said. */
export interface Part {
  page: string;
  /** The title of its page. */
  title: string;
  /** Undefined: what a page says before its first part. */
  anchor?: string;
  heading: string;
  text: string;
}

export interface Found extends Part {
  /** What is around the longest word that was found: before it, itself and after it. */
  around: [string, string, string];
}

const AROUND = 60;
const MOST = 30;

/** Without accents or capitals, and as long as it was. */
const plain = (text: string) =>
  Array.from(text, (letter) => (letter.length > 1 ? letter : letter.normalize("NFD")[0].toLowerCase()[0])).join("");

/** What a page says, without how it is written. */
const said = (text: string) => text
  .replace(/<!--[\s\S]*?-->/g, " ")
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/^```\w*$/gm, " ")
  .replace(/^\|[-|: ]+\|$/gm, " ")
  .replace(/^(?:[-*>] |\d+\. |#+ )/gm, "")
  .replace(/\*\*|`/g, "")
  .replace(/\|/g, " ")
  .replace(/\*(\S(?:[^*\n]*\S)?)\*/g, "$1")
  .replace(/\s+/g, " ")
  .trim();

export function partsOf(pages: Page[]): Part[] {
  return pages.flatMap(({ id, title, text }) => {
    const [first, ...rest] = text.replace(/\r\n/g, "\n").split(/^<a id="([\w-]+)"><\/a>\n+(?=#)/m);
    const parts: Part[] = [{ page: id, title, heading: title, text: said(first.replace(/^# .*$/m, "")) }];
    for (let at = 0; at < rest.length; at += 2) {
      const [heading, ...lines] = rest[at + 1].split("\n");
      parts.push({ page: id, title, anchor: rest[at], heading: said(heading), text: said(lines.join("\n")) });
    }
    return parts;
  });
}

/** The parts that say every word, first the ones that are about them. */
export function find(parts: Part[], wanted: string): Found[] {
  const words = plain(wanted.normalize("NFC")).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return parts
    .flatMap((part) => {
      const heading = plain(`${part.heading} ${part.title}`);
      const text = plain(part.text);
      if (!words.every((word) => heading.includes(word) || text.includes(word))) return [];
      const about = words.filter((word) => plain(part.heading).includes(word)).length;
      // the longest one says more than a «with»
      const [at, length] = [...words].sort((a, b) => b.length - a.length).map((word) => [text.indexOf(word), word.length]).find(([place]) => place >= 0) ?? [0, 0];
      const from = at <= AROUND ? 0 : part.text.lastIndexOf(" ", at - AROUND) + 1;
      const until = at + length + AROUND >= part.text.length ? part.text.length : part.text.indexOf(" ", at + length + AROUND);
      const to = until < 0 ? part.text.length : until;
      const around: Found["around"] = [
        `${from ? "… " : ""}${part.text.slice(from, at)}`, part.text.slice(at, at + length),
        `${part.text.slice(at + length, to)}${to < part.text.length ? " …" : ""}`,
      ];
      return [{ ...part, around, about }];
    })
    .sort((a, b) => b.about - a.about)
    .slice(0, MOST)
    .map(({ about: _, ...found }) => found);
}
