import { AlertTriangle, Copy, Info, LoaderCircle, Maximize2, PanelRightClose, RotateCcw, Save, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useSaveScript } from "../../../api/code";
import { useOperations } from "../../../api/queries";
import type { CodeLanguage, CodeLanguageId, DatasetEntry } from "../../../api/types";
import { errorText } from "../../../i18n/errors";
import buttons from "../../../ui/buttons.module.css";
import { CodeEditor } from "../../../ui/CodeEditor";
import styles from "./Code.module.css";
import { SaveScriptDialog } from "./SaveScriptDialog";
import { useCodeView } from "./store";
import { useDatasetCode, type DatasetCode } from "./useCode";

/** Copy to the clipboard; ``copied`` reports the outcome for a status message. */
function useCopy() {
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
function LanguageSelect({ languages, compact = false, id }: { languages: CodeLanguage[]; compact?: boolean;
                                                               id?: string }) {
  const { t } = useTranslation();
  const language = useCodeView((state) => state.language);
  const setLanguage = useCodeView((state) => state.setLanguage);
  return (
    <select
      id={id}
      className={compact ? styles.compactSelect : styles.select}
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
 *  a failing step, an earlier state, hand edits. Never only a color: each line has an icon and text. */
function CodeNotices({ code, viewed, compact = false }: { code: DatasetCode; viewed: number | null; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const operations = useOperations(i18n.language);
  const generated = code.generated;
  if (!generated) return null;
  const title = (name: string) => operations.data?.find((item) => item.name === name)?.title ?? name;
  const items: { key: string; warn: boolean; text: string }[] = [];
  if (viewed !== null && generated.history_steps > 0) {
    items.push({ key: "state", warn: false, text: t("code.readOnlyState", { k: viewed }) });
  }
  if (generated.issue && (viewed === null || generated.issue.index < viewed)) {
    items.push({ key: "issue", warn: true, text: t("code.issue", { n: generated.issue.index + 1 }) });
  }
  for (const problem of generated.problems) {
    items.push({
      key: `problem-${problem.step}`,
      warn: true,
      text: t("code.problem", {
        step: problem.step,
        operation: title(problem.operation),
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
    <ul className={`${styles.notices} ${compact ? styles.compact : ""}`} aria-label={t("code.notices")}>
      {items.map((item) => (
        <li key={item.key} className={item.warn ? styles.warn : styles.notice}>
          {item.warn ? <AlertTriangle size={14} aria-hidden="true" /> : <Info size={14} aria-hidden="true" />}
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

function CodeBody({ code, dataset, readOnly, label, wrap = false }: { code: DatasetCode; dataset: DatasetEntry;
                                                                     readOnly: boolean; label: string; wrap?: boolean }) {
  const { t } = useTranslation();
  const language = useCodeView((state) => state.language);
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
        <LoaderCircle size={14} aria-hidden="true" /> {t("code.loading")}
      </p>
    );
  }
  if (!code.generated.code) {
    return <p className={styles.state}>{t("code.noSteps", { dataset: dataset.name })}</p>;
  }
  return (
    <CodeEditor
      value={code.text}
      language={language}
      label={label}
      readOnly={readOnly}
      wrap={wrap}
      onChange={readOnly ? undefined : code.edit}
    />
  );
}

/** Code panel beside the table: the code of the state shown, read only, in the chosen language. */
export function CodePanel({ dataset, viewed }: { dataset: DatasetEntry; viewed: number | null }) {
  const { t } = useTranslation();
  const code = useDatasetCode(dataset, viewed);
  const setPanelOpen = useCodeView((state) => state.setPanelOpen);
  const setTab = useCodeView((state) => state.setTab);
  const { copied, copy } = useCopy();
  const label = code.generated
    ? t("code.editorLabel", { language: code.generated.label, dataset: dataset.name })
    : t("code.panelTitle");
  return (
    <section className={styles.panel} aria-labelledby="code-panel-title">
      <div className={styles.panelHeader}>
        <h2 id="code-panel-title" className={styles.panelTitle}>
          {t("code.panelTitle")}
        </h2>
        <LanguageSelect languages={code.languages} compact />
        <button
          type="button"
          className={buttons.icon}
          aria-label={t("code.copy")}
          title={t("code.copy")}
          disabled={!code.text}
          onClick={() => void copy(code.text)}
        >
          <Copy size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={buttons.icon}
          aria-label={t("code.openInTab")}
          title={t("code.openInTab")}
          onClick={() => setTab("code")}
        >
          <Maximize2 size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={buttons.icon}
          aria-label={t("code.hidePanel")}
          title={t("code.hidePanel")}
          onClick={() => setPanelOpen(false)}
        >
          <PanelRightClose size={14} aria-hidden="true" />
        </button>
      </div>
      <CodeNotices code={code} viewed={viewed} compact />
      <div className={styles.panelBody}>
        <CodeBody code={code} dataset={dataset} readOnly label={label} wrap />
      </div>
      {copied && (
        <p role="status" className={`${styles.panelFooter} ${styles.status}`}>
          {copied === "ok" ? t("code.copied") : t("code.copyFailed")}
        </p>
      )}
    </section>
  );
}

/** A script of the project open in the Code tab: edited and saved back to its file. */
function ScriptEditor() {
  const { t } = useTranslation();
  const script = useCodeView((state) => state.script)!;
  const editScript = useCodeView((state) => state.editScript);
  const scriptSaved = useCodeView((state) => state.scriptSaved);
  const closeScript = useCodeView((state) => state.closeScript);
  const save = useSaveScript();
  const { copied, copy } = useCopy();
  const dirty = script.code !== script.saved;

  const submit = async () => {
    try {
      await save.mutateAsync({ name: script.name, language: script.language, code: script.code, overwrite: true });
      scriptSaved(script.code);
    } catch {
      // shown below
    }
  };

  return (
    <div className={styles.tab}>
      <div className={styles.bar}>
        <span className={styles.barLabel}>{t("code.scriptTitle")}</span>
        <span className={styles.scriptPath}>{script.path}</span>
        {dirty && <span className={styles.status}>· {t("code.unsaved")}</span>}
        <span className={styles.spacer} />
        <button type="button" className={buttons.button} onClick={() => void copy(script.code)}>
          <Copy size={14} aria-hidden="true" />
          {t("code.copy")}
        </button>
        <button type="button" className={buttons.primary} disabled={!dirty || save.isPending} onClick={() => void submit()}>
          <Save size={14} aria-hidden="true" />
          {t("code.saveScriptFile")}
        </button>
        <button type="button" className={buttons.button} onClick={closeScript}>
          <X size={14} aria-hidden="true" />
          {dirty ? t("code.discardAndClose") : t("code.closeScript")}
        </button>
      </div>
      {save.isError && (
        <p role="alert" className={styles.warn}>
          {errorText(t, save.error)}
        </p>
      )}
      {copied && (
        <p role="status" className={styles.status}>
          {copied === "ok" ? t("code.copied") : t("code.copyFailed")}
        </p>
      )}
      <div className={styles.editor}>
        <CodeEditor
          value={script.code}
          language={script.language}
          label={t("code.scriptLabel", { path: script.path })}
          onChange={editScript}
        />
      </div>
    </div>
  );
}

/** The Code tab: the full editor of the generated code (editable on the current state) or of a saved script. */
export function CodeTab({ dataset, viewed }: { dataset: DatasetEntry; viewed: number | null }) {
  const { t } = useTranslation();
  const script = useCodeView((state) => state.script);
  const code = useDatasetCode(dataset, viewed, script === null);
  const [saving, setSaving] = useState(false);
  const { copied, copy } = useCopy();
  if (script) return <ScriptEditor />;
  const generated = code.generated;
  const language = code.languages.find((item) => item.id === generated?.language);
  const label = generated
    ? t("code.editorLabel", { language: generated.label, dataset: dataset.name })
    : t("code.panelTitle");
  return (
    <div className={styles.tab}>
      <div className={styles.bar}>
        <label className={styles.barLabel} htmlFor="code-language">
          {t("code.language")}
        </label>
        <LanguageSelect languages={code.languages} id="code-language" />
        <span className={styles.spacer} />
        {code.draft && (
          <button type="button" className={buttons.button} onClick={code.regenerate}>
            <RotateCcw size={14} aria-hidden="true" />
            {t("code.regenerate")}
          </button>
        )}
        <button type="button" className={buttons.button} disabled={!code.text} onClick={() => void copy(code.text)}>
          <Copy size={14} aria-hidden="true" />
          {t("code.copy")}
        </button>
        <button
          type="button"
          className={buttons.primary}
          disabled={!code.text || !language}
          onClick={() => setSaving(true)}
        >
          <Save size={14} aria-hidden="true" />
          {t("code.saveScript")}
        </button>
      </div>
      <p className={styles.status}>{t("code.independent")}</p>
      {copied && (
        <p role="status" className={styles.status}>
          {copied === "ok" ? t("code.copied") : t("code.copyFailed")}
        </p>
      )}
      <CodeNotices code={code} viewed={viewed} />
      <div className={styles.editor}>
        <CodeBody code={code} dataset={dataset} readOnly={!code.editable} label={label} />
      </div>
      {saving && language && (
        <SaveScriptDialog
          code={code.text}
          language={language}
          datasetId={dataset.id}
          defaultName={dataset.name}
          onClose={() => setSaving(false)}
        />
      )}
    </div>
  );
}
