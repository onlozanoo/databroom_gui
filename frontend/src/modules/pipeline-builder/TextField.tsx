import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import forms from "../../ui/forms.module.css";

/**
 * A text of the workflow, kept when the field is left (or with Enter, for one line): typing is one change to undo, not
 * one a letter.
 */
export function TextField({ label, value, onCommit, multiline = false }: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  multiline?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const last = useRef({ draft, value, onCommit });
  last.current = { draft, value, onCommit };
  const commit = () => {
    const now = last.current;
    if (now.draft === now.value) return;
    last.current = { ...now, value: now.draft };
    now.onCommit(now.draft);
  };
  // the field can go without losing the focus first: another thing gets selected
  const leave = useRef(commit);
  leave.current = commit;
  useEffect(() => () => leave.current(), []);

  const props = {
    className: forms.input,
    value: draft,
    onBlur: commit,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onKeyDown: (event: KeyboardEvent) => {
      const save = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s";
      if (save || (event.key === "Enter" && (!multiline || event.ctrlKey || event.metaKey))) commit();
    },
  };
  return (
    <label className={forms.field}>
      <span className={forms.label}>{label}</span>
      {multiline ? <textarea rows={6} {...props} /> : <input {...props} />}
    </label>
  );
}
