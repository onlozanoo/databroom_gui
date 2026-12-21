import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { MSSQL, sql } from "@codemirror/lang-sql";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { r } from "@codemirror/legacy-modes/mode/r";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import {
  Annotation,
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";

import type { CodeLanguageId } from "../api/types";

/** Colors come from the theme tokens (--code-*), so light and dark need no second style. */
const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.moduleKeyword],
    color: "var(--code-keyword)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--code-number)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "var(--code-comment)", fontStyle: "italic" },
  { tag: [tags.function(tags.definition(tags.variableName)), tags.definition(tags.className)], fontWeight: "700" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--surface)", color: "var(--ink)" },
  "&.cm-focused": { outline: "2px solid var(--accent)", outlineOffset: "-2px" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", fontSize: "13px", lineHeight: "20px" },
  ".cm-content": { caretColor: "var(--ink)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ink)" },
  ".cm-gutters": {
    backgroundColor: "var(--surface-alt)",
    color: "var(--muted)",
    border: "none",
    borderRight: "1px solid var(--line)",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--accent) 7%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--ink)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--accent) 28%, transparent)",
  },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--accent) 14%, transparent)" },
  ".cm-panels": { backgroundColor: "var(--surface-alt)", color: "var(--ink)" },
  // lines of the chosen step: a tint and a bar on the left edge (not only a color)
  ".cm-db-marked": {
    backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)",
    boxShadow: "inset 3px 0 0 var(--accent)",
  },
});

/** Lines to mark (1-based, inclusive). */
export interface MarkedLines {
  first: number;
  last: number;
}

const setMarked = StateEffect.define<MarkedLines | null>();
const markedLine = Decoration.line({ class: "cm-db-marked" });

function markLines(state: EditorState, lines: MarkedLines | null): DecorationSet {
  if (!lines) return Decoration.none;
  const builder = new RangeSetBuilder<Decoration>();
  for (let n = Math.max(1, lines.first); n <= Math.min(lines.last, state.doc.lines); n += 1) {
    const line = state.doc.line(n);
    builder.add(line.from, line.from, markedLine);
  }
  return builder.finish();
}

/** The marked lines: set by ``setMarked``, kept in place while the text is edited. */
const marked = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setMarked)) next = markLines(transaction.state, effect.value);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Marks the replacement of the document by a new ``value`` (not typed: ``onChange`` is not called). */
const external = Annotation.define<boolean>();

function languageSupport(language: CodeLanguageId): Extension {
  if (language === "r") return StreamLanguage.define(r);
  if (language === "tsql") return sql({ dialect: MSSQL });
  return python();
}

interface CodeEditorProps {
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

/**
 * CodeMirror 6 editor (user decision 2026-12-18). The text follows ``value``: when it changes from outside,
 * the document is replaced; typing calls ``onChange``. Tab is left to keyboard navigation (no focus trap).
 */
export function CodeEditor({
  value,
  language,
  label,
  readOnly = false,
  wrap = false,
  mark = null,
  onChange,
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  const compartments = useRef({ language: new Compartment(), access: new Compartment(), label: new Compartment() });

  const access = (only: boolean): Extension => [EditorState.readOnly.of(only), EditorView.editable.of(!only)];
  const labelled = (text: string): Extension =>
    EditorView.contentAttributes.of({ "aria-label": text, ...(readOnly ? { "aria-readonly": "true" } : {}) });

  useEffect(() => {
    const { language: languageSlot, access: accessSlot, label: labelSlot } = compartments.current;
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          syntaxHighlighting(highlight),
          theme,
          marked,
          wrap ? EditorView.lineWrapping : [],
          languageSlot.of(languageSupport(language)),
          accessSlot.of(access(readOnly)),
          // the code takes focus, read-only too, so the keyboard can read and scroll it (editable content is in the
          // tab order anyway; the attribute says so to checkers such as axe)
          EditorView.contentAttributes.of({ tabindex: "0" }),
          labelSlot.of(labelled(label)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.every((tr) => tr.annotation(external))) {
              changed.current?.(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
    // created once; the effects below follow the props
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: value },
      annotations: external.of(true),
    });
  }, [value]);

  // after the text effect above: the lines are those of the new text
  const markFirst = mark?.first ?? null;
  const markLast = mark?.last ?? null;
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const lines = markFirst === null || markLast === null ? null : { first: markFirst, last: markLast };
    const effects: StateEffect<unknown>[] = [setMarked.of(lines)];
    if (lines && lines.first <= editor.state.doc.lines) {
      effects.push(EditorView.scrollIntoView(editor.state.doc.line(lines.first).from, { y: "center" }));
    }
    editor.dispatch({ effects });
  }, [value, markFirst, markLast]);

  useEffect(() => {
    view.current?.dispatch({ effects: compartments.current.language.reconfigure(languageSupport(language)) });
  }, [language]);

  useEffect(() => {
    view.current?.dispatch({
      effects: [
        compartments.current.access.reconfigure(access(readOnly)),
        compartments.current.label.reconfigure(labelled(label)),
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, label]);

  return <div ref={host} style={{ height: "100%", minHeight: 0 }} data-testid="code-editor" />;
}
