import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import forms from "./forms.module.css";

/**
 * A text kept when the field is left (or with Enter, for one line): typing is one change to undo, not
 * one a letter.
 */
export function TextField({ label, hideLabel, value, onCommit, multiline = false, number, placeholder, tidy = (text) => text }: {
  label: string;
  /** The label is only for who does not see where the field is. */
  hideLabel?: boolean;
  value: string;
  onCommit: (value: string) => void;
  multiline?: boolean;
  /** It is a number, within these limits. */
  number?: { min: number; max: number; step?: number | "any" };
  placeholder?: string;
  /** What is kept of what was typed. */
  tidy?: (text: string) => string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const last = useRef({ draft, value, onCommit });
  last.current = { draft, value, onCommit };
  const commit = () => {
    const now = last.current;
    const kept = tidy(now.draft);
    if (kept !== now.draft) setDraft(kept);
    if (kept === now.value) return;
    last.current = { ...now, draft: kept, value: kept };
    now.onCommit(kept);
  };
  // the field can go without losing the focus first: another thing gets selected
  const leave = useRef(commit);
  leave.current = commit;
  useEffect(() => () => leave.current(), []);

  const props = {
    className: forms.input,
    value: draft,
    placeholder,
    onBlur: commit,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onKeyDown: (event: KeyboardEvent) => {
      const save = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s";
      if (save || (event.key === "Enter" && (!multiline || event.ctrlKey || event.metaKey))) commit();
    },
  };
  return (
    <label className={hideLabel ? undefined : forms.field}>
      <span className={hideLabel ? "visually-hidden" : forms.label}>{label}</span>
      {multiline ? <textarea rows={6} {...props} /> : <input {...props} {...(number && { type: "number", ...number })} />}
    </label>
  );
}
