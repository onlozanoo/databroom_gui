import ReactMarkdown, { type Components } from "react-markdown";

const components: Components = {
  // only addresses of other sites and mail: any other would be read as a page of this app
  a: ({ href, children }) =>
    /^(https?:|mailto:)/i.test(href ?? "") ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => <span>{alt}</span>,
};

/** Loaded by ``Markdown.tsx`` when it is needed. */
export default function MarkdownText({ text }: { text: string }) {
  return <ReactMarkdown components={components}>{text}</ReactMarkdown>;
}
