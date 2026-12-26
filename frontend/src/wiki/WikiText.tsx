import type { Paragraph, Root, RootContent } from "mdast";
import { useMemo, type ComponentType, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/** The HTML of a block that has nothing else: an anchor is a paragraph, a comment is a block of its own. */
const htmlOf = (node: RootContent): string | null =>
  node.type === "html" ? node.value
    : node.type === "paragraph" && node.children.every((child) => child.type === "html")
      ? node.children.map((child) => (child as { value: string }).value).join("") : null;

/**
 * What the pages say in HTML, which GitHub does not show: ``<a id="x"></a>`` names what follows it, and
 * ``<!-- example: x -->`` is the button that opens an example (``<!-- example -->``: the project). Any other is for the
 * tests and is left out.
 */
function remarkGuide() {
  return (tree: Root) => {
    let id: string | undefined;
    tree.children = tree.children.flatMap((node): RootContent[] => {
      const html = htmlOf(node);
      if (html === null) {
        if (id) node.data = { ...node.data, hProperties: { id, tabIndex: -1 } };
        id = undefined;
        return [node];
      }
      id = /^<a id="([\w-]+)"><\/a>$/.exec(html.trim())?.[1] ?? id;
      const example = /^<!-- example(?:: ([\w-]+))? -->$/.exec(html.trim());
      return example ? [{ type: "paragraph", children: [], data: { hName: "guide-example", hProperties: { name: example[1] } } } as Paragraph] : [];
    });
  };
}

export interface WikiTextProps {
  text: string;
  /** What a link opens: the address of a place of the guide and what a click does, or null when it goes out of it. */
  linkOf: (href: string) => { href: string; onClick?: (event: MouseEvent) => void } | null;
  imageOf: (name: string) => string | undefined;
  Example: ComponentType<{ name?: string }>;
}

/** A page of a guide with its format. Loaded by ``Reader.tsx`` when a guide is opened. */
export default function WikiText({ text, linkOf, imageOf, Example }: WikiTextProps) {
  const { t } = useTranslation();
  // the same ones while the page is the same: with others, a button of the page would forget what it is doing
  const components = useMemo(() => ({
    a: ({ href = "", children }: { href?: string; children?: ReactNode }) => {
      const inside = linkOf(href);
      return inside ? <a {...inside}>{children}</a> : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
    },
    // a picture of the whole window is small in the panel: it opens on its own
    img: ({ src = "", alt = "" }: { src?: string; alt?: string }) => {
      const image = imageOf(src);
      return image ? (
        <a href={image} target="_blank" rel="noopener noreferrer" title={t("guide.openImage")}>
          <img src={image} alt={alt} loading="lazy" />
        </a>
      ) : <span>{alt}</span>;
    },
    // a table is wider than the panel: it scrolls, also with the keyboard
    table: ({ children }: { children?: ReactNode }) => (
      <div role="region" aria-label={t("guide.table")} tabIndex={0} data-table>
        <table>{children}</table>
      </div>
    ),
    "guide-example": Example,
  }), [t, linkOf, imageOf, Example]);
  return <ReactMarkdown skipHtml remarkPlugins={[remarkGfm, remarkGuide]} components={components as Components}>{text}</ReactMarkdown>;
}
