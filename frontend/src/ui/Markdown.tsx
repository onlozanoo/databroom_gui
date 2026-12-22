import { lazy, Suspense } from "react";

import styles from "./Markdown.module.css";

// the parser loads the first time a text is shown with its format
const MarkdownText = lazy(() => import("./MarkdownText"));

/**
 * A Markdown text with its format. HTML in it shows as text, images as their description (nothing is requested from
 * other sites) and links open in another tab. While the parser loads, the text shows as it was written.
 */
export function Markdown({ text }: { text: string }) {
  return (
    <div className={styles.markdown}>
      <Suspense fallback={<p className={styles.plain}>{text}</p>}>
        <MarkdownText text={text} />
      </Suspense>
    </div>
  );
}
