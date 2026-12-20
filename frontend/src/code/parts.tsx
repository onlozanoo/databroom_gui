import { AlertTriangle, Info, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { untrustedIn } from "../api/review";
import type { CodeLanguage, CodeLanguageId } from "../api/types";
import { errorText } from "../i18n/errors";
import { useStepTitle, type TitledStep } from "../operations/titles";
import { CodeEditor, type MarkedLines } from "../ui/CodeEditor";
import styles from "./Code.module.css";
import { ReviewButton } from "./ReviewDialog";
import { useCodeWorkspace } from "./store";
import type { DatasetCode } from "./useCode";

/** Copy to the clipboard; ``copied`` reports the outcome for a status message. */
export function useCopy() {
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
  };
  return { copied, copy, reset: () => setCopied(null) };
}

/** ``id``: the select is named by a visible label element; without it, by ``aria-label``. */
export function LanguageSelect({ languages, id }: { languages: CodeLanguage[]; id?: string }) {
  const { t } = useTranslation();
  const language = useCodeWorkspace((state) => state.language);
  const setLanguage = useCodeWorkspace((state) => state.setLanguage);
  return (
    <select
      id={id}
      className={styles.select}
      aria-label={id ? undefined : t("code.language")}
      value={language}
      onChange={(event) => setLanguage(event.target.value as CodeLanguageId)}
    >
      {languages.map((item) => (
        <option key={item.id} value={item.id}>
          {item.label}
        </option>
      ))}
    </select>
  );
}

/** What the reader must know about the code shown: steps it cannot express, options it does not repeat,
 *  a failing step, an earlier state, hand edits. Never only a color: each line has an icon and text. ``steps``: the
 *  ones of the dataset or the pipeline. */
export function CodeNotices({ code, viewed, steps }: { code: DatasetCode; viewed: number | null; steps: TitledStep[] }) {
  const { t } = useTranslation();
  const stepTitle = useStepTitle();
  const generated = code.generated;
  if (!generated) return null;
  const items: { key: string; warn: boolean; text: string; review?: unknown }[] = [];
  if (viewed !== null && generated.history_steps > 0) {
    items.push({ key: "state", warn: false, text: t("code.readOnlyState", { k: viewed }) });
  }
  if (code.sampled && generated.history_steps > 0) {
    items.push({ key: "sample", warn: false, text: t("code.fromAllRows") });
  }
  if (generated.issue && (viewed === null || generated.issue.index < viewed)) {
    const waits = untrustedIn(generated.issue) !== null;
    items.push({
      key: "issue", warn: true, text: t(waits ? "code.issueWaits" : "code.issue", { n: generated.issue.index + 1 }),
      review: generated.issue,
    });
  }
  for (const problem of generated.problems) {
    items.push({
      key: `problem-${problem.step}`,
      warn: true,
      text: t("code.problem", {
        step: (problem.index ?? problem.step - 1) + 1,
        operation: stepTitle(steps[problem.index ?? -1] ?? { function: problem.operation }),
        language: generated.label,
        reason: problem.reason,
      }),
    });
  }
  for (const note of generated.notes) {
    items.push({
      key: `note-${note.option}`,
      warn: true,
      text: t(`code.note_${note.option}`, { value: note.value, defaultValue: t("code.note_other", note) }),
    });
  }
  if (code.outdated) items.push({ key: "outdated", warn: true, text: t("code.outdated") });
  else if (code.draft) items.push({ key: "edited", warn: false, text: t("code.edited") });
  if (items.length === 0) return null;
  return (
    <ul className={styles.notices} aria-label={t("code.notices")}>
      {items.map((item) => (
        <li key={item.key} className={item.warn ? styles.warn : styles.notice}>
          {item.warn ? <AlertTriangle size={14} aria-hidden="true" /> : <Info size={14} aria-hidden="true" />}
          <span>{item.text}</span>
          <ReviewButton error={item.review} />
        </li>
      ))}
    </ul>
  );
}

/** The generated code in the editor, or why there is none yet (loading, error, no steps). ``name``: the dataset or
 *  pipeline it comes from; ``mark``: lines to highlight (the chosen step's). */
export function CodeBody({ code, name, label, mark = null }: { code: DatasetCode; name: string; label: string;
                                                               mark?: MarkedLines | null }) {
  const { t } = useTranslation();
  const language = useCodeWorkspace((state) => state.language);
  if (code.error) {
    return (
      <p role="alert" className={styles.state}>
        {t("code.error")}: {errorText(t, code.error)}
      </p>
    );
  }
  if (!code.generated) {
    return (
      <p role="status" className={styles.state}>
        <LoaderCircle size={14} aria-hidden="true" /> {t(code.sampled ? "code.loadingAllRows" : "code.loading")}
      </p>
    );
  }
  if (!code.generated.code) {
    return <p className={styles.state}>{t(code.generated?.issue ? "code.nothingBefore" : "code.noSteps", { dataset: name })}</p>;
  }
  return (
    <CodeEditor
      value={code.text}
      language={language}
      label={label}
      readOnly={!code.editable}
      mark={mark}
      onChange={code.editable ? code.edit : undefined}
    />
  );
}
