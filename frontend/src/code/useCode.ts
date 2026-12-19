import { useCallback } from "react";

import { useCodeLanguages, useGeneratedCode } from "../api/code";
import type { CodeLanguage, DatasetEntry, GeneratedCode } from "../api/types";
import { draftKey, useCodeWorkspace, type CodeDraft } from "./store";

export interface DatasetCode {
  languages: CodeLanguage[];
  /** The generated code of the dataset state shown (``undefined`` while loading or after an error). */
  generated: GeneratedCode | undefined;
  error: unknown;
  /** What the editor shows: the edited draft (current state only) or the generated code. */
  text: string;
  /** Edits are possible on the current state only; an earlier state is shown read-only. */
  editable: boolean;
  draft: CodeDraft | undefined;
  /** The history changed after the draft was edited: the draft no longer matches the steps. */
  outdated: boolean;
  edit: (code: string) => void;
  regenerate: () => void;
}

/** Generated code without its "Date:" header line, which changes each time the code is generated. */
const withoutDate = (code: string) => code.replace(/^(#|--) Date: .*$/m, "");

/**
 * The code of the active dataset in the chosen language: generated from the dataset's steps (state ``viewed``
 * or the current one) and, on the current state, the user's edits. Edits are never synced back to the steps.
 */
export function useDatasetCode(dataset: DatasetEntry | null, viewed: number | null, enabled = true): DatasetCode {
  const language = useCodeWorkspace((state) => state.language);
  const languages = useCodeLanguages();
  const query = useGeneratedCode(dataset, language, viewed, enabled);
  const key = dataset ? draftKey(dataset.id, language) : "";
  const draft = useCodeWorkspace((state) => (key ? state.drafts[key] : undefined));
  const setDraft = useCodeWorkspace((state) => state.setDraft);
  const discardDraft = useCodeWorkspace((state) => state.discardDraft);

  // placeholder data of another dataset, language or state is not shown as this one's code
  const generated =
    query.data && dataset && query.data.dataset_id === dataset.id && query.data.language === language &&
    (query.data.at ?? null) === viewed
      ? query.data
      : undefined;
  const editable = viewed === null;
  const shownDraft = editable ? draft : undefined;
  const text = shownDraft?.code ?? generated?.code ?? "";

  const edit = useCallback(
    (code: string) => {
      if (!key || !generated) return;
      setDraft(key, { code, base: draft?.base ?? generated.code });
    },
    [key, generated, draft, setDraft],
  );

  return {
    languages: languages.data ?? [],
    generated,
    error: query.error,
    text,
    editable,
    draft: shownDraft,
    outdated: Boolean(shownDraft && generated && withoutDate(shownDraft.base) !== withoutDate(generated.code)),
    edit,
    regenerate: () => key && discardDraft(key),
  };
}
