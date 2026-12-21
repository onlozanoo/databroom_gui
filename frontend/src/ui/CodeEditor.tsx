import { lazy, Suspense } from "react";

import type { CodeLanguageId } from "../api/types";
import styles from "./CodeEditor.module.css";

/** Lines to mark (1-based, inclusive). */
export interface MarkedLines {
  first: number;
  last: number;
}

export interface CodeEditorProps {
  value: string;
  language: CodeLanguageId;
  /** Accessible name of the text area. */
  label: string;
  readOnly?: boolean;
  /** Wrap long lines instead of scrolling sideways (narrow panels). */
  wrap?: boolean;
  /** Lines to mark and scroll to (the code of a chosen step); null for none. */
  mark?: MarkedLines | null;
  onChange?: (value: string) => void;
}

// CodeMirror and its languages are a third of the app's code: they load the first time an editor is shown
const CodeMirrorEditor = lazy(() => import("./CodeMirrorEditor"));

/**
 * The code editor (CodeMirror 6, ``CodeMirrorEditor.tsx``). While CodeMirror loads, the code shows as plain text in
 * the same font and place, so nothing moves when the editor takes over.
 */
export function CodeEditor(props: CodeEditorProps) {
  return (
    <Suspense
      fallback={
        <pre className={props.wrap ? `${styles.loading} ${styles.wrap}` : styles.loading} aria-busy="true">
          {props.value}
        </pre>
      }
    >
      <CodeMirrorEditor {...props} />
    </Suspense>
  );
}
