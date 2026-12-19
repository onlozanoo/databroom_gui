import {
  AlertTriangle,
  Copy,
  FileCode2,
  FileUp,
  NotebookPen,
  PanelBottomClose,
  PanelRightClose,
  PanelRightOpen,
  Play,
  RotateCcw,
  Save,
  Square,
  SquareTerminal,
  X,
} from "lucide-react";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import { useCodeLanguages, useSaveScript } from "../../api/code";
import { useActiveDataset, useDatasetIssue, useDatasetPreview } from "../../api/datasets";
import { useOperations } from "../../api/queries";
import { useCancelRun, useRun, useRunScript, useRuns } from "../../api/runs";
import type { CellValue, DatasetEntry, GeneratedCode, Step } from "../../api/types";
import { CodeBody, CodeNotices, LanguageSelect, useCopy } from "../../code/parts";
import { limitText, RunStatusText, TrustDialog } from "../../code/RunParts";
import { ExportNotebookDialog, SaveScriptDialog } from "../../code/SaveScriptDialog";
import { scriptTab, useCodeWorkspace, type CodeTabId, type OpenScript } from "../../code/store";
import { useDatasetCode } from "../../code/useCode";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { CodeEditor } from "../../ui/CodeEditor";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./CodeModule.module.css";

const PREVIEW_ROWS = 50;

/** The state shown for the dataset: the steps included, ``null`` for the current state (clamped to the history). */
function useShownState(dataset: DatasetEntry | null): [number | null, (at: number | null) => void] {
  const stored = useCodeWorkspace((state) => (dataset ? state.at[dataset.id] : undefined));
  const setAt = useCodeWorkspace((state) => state.setAt);
  const at = stored === undefined || stored === null || !dataset || stored >= dataset.steps.length ? null : stored;
  return [at, (value) => dataset && setAt(dataset.id, value)];
}

/** Steps column: the source, then each step; choosing one shows the code and the data after it. */
function StepsColumn({ dataset, at, onSelect }: { dataset: DatasetEntry; at: number | null;
                                                  onSelect: (at: number | null) => void }) {
  const { t, i18n } = useTranslation();
  const operations = useOperations(i18n.language);
  const issue = useDatasetIssue(dataset);
  const title = (step: Step) => operations.data?.find((item) => item.name === step.function)?.title ?? step.function;
  const count = dataset.steps.length;
  // position k = the state after k steps; the last one is the current state
  const selected = at ?? count;
  const choose = (k: number) => onSelect(k >= count ? null : k);
  return (
    <nav className={styles.steps} aria-label={t("modules.code.steps")}>
      <h2 className={styles.columnTitle}>{t("modules.code.steps")}</h2>
      <ol className={styles.stepList}>
        {[null, ...dataset.steps].map((step, k) => {
          const failing = issue !== null && step !== null && issue.index === k - 1;
          const notRun = issue !== null && step !== null && k - 1 > issue.index;
          const label = step === null ? t("modules.code.source") : title(step);
          return (
            <li key={step?.id ?? "source"}>
              <button
                type="button"
                className={styles.step}
                aria-current={selected === k ? "step" : undefined}
                disabled={notRun || failing}
                onClick={() => choose(k)}
                title={step && !step.enabled ? t("modules.code.disabledStep") : undefined}
              >
                <span className={styles.stepNumber}>{k}</span>
                <span className={step && !step.enabled ? `${styles.stepName} ${styles.disabled}` : styles.stepName}>
                  {label}
                </span>
                {step && !step.enabled && <span className="visually-hidden">({t("modules.code.disabledStep")})</span>}
                {failing && (
                  <AlertTriangle size={14} className={styles.failing} aria-label={t("modules.code.failingStep")} />
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const cellText = (value: CellValue | undefined) => (value === null || value === undefined ? "" : String(value));

/** Preview column: the first rows of the dataset in the state chosen in the steps column. */
function PreviewColumn({ dataset, at, onHide }: { dataset: DatasetEntry; at: number | null; onHide: () => void }) {
  const { t } = useTranslation();
  const preview = useDatasetPreview(dataset.id, at);
  const ready = preview.isSuccess && preview.data.dataset_id === dataset.id && (preview.data.at ?? null) === at;
  return (
    <section className={styles.preview} aria-labelledby="code-preview-title">
      <div className={styles.columnHeader}>
        <h2 id="code-preview-title" className={styles.columnTitle}>
          {t("modules.code.preview")}
        </h2>
        <button
          type="button"
          className={buttons.icon}
          aria-label={t("modules.code.hidePreview")}
          title={t("modules.code.hidePreview")}
          onClick={onHide}
        >
          <PanelRightClose size={14} aria-hidden="true" />
        </button>
      </div>
      {preview.isError && (
        <p role="alert" className={styles.muted}>
          {errorText(t, preview.error)}
        </p>
      )}
      {!ready && !preview.isError && <p className={styles.muted}>{t("modules.code.loadingPreview")}</p>}
      {ready && (
        <>
          <p className={styles.muted}>
            {t("modules.code.previewShape", {
              rows: preview.data.total_rows.toLocaleString(),
              columns: preview.data.total_columns,
              shown: Math.min(PREVIEW_ROWS, preview.data.rows.length),
            })}
          </p>
          <div className={styles.previewTable}>
            <table aria-label={t("modules.code.previewTable", { dataset: dataset.name })}>
              <thead>
                <tr>
                  {preview.data.columns.map((column) => (
                    <th key={column.name} scope="col">
                      <span className={styles.columnName}>{column.name}</span>
                      <span className={styles.dtype}>{column.dtype}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.data.rows.slice(0, PREVIEW_ROWS).map((row, index) => (
                  <tr key={index}>
                    {row.map((value, column) => (
                      <td key={column} className={value === null ? styles.null : undefined}>
                        {cellText(value)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * The lines of the chosen step (the last one of the state shown) and a sentence that says where they are.
 * Nothing when the code shown is a hand-edited draft (its lines no longer follow the steps), on the source, or
 * when Core does not report lines.
 */
function chosenStepLines(t: TFunction, dataset: DatasetEntry,
                         at: number | null, generated: GeneratedCode | undefined, edited: boolean) {
  const index = (at ?? dataset.steps.length) - 1;
  if (!generated?.code || !generated.spans || edited || index < 0) return { mark: null, text: null };
  if (generated.issue && index >= generated.issue.index) return { mark: null, text: null };  // notices say it
  const step = index + 1;
  const span = generated.spans.find((item) => item.index === index);
  if (!span) {
    const disabled = dataset.steps[index] && !dataset.steps[index].enabled;
    return { mark: null, text: t(disabled ? "modules.code.stepDisabledNoLines" : "modules.code.stepNoLines", { step }) };
  }
  const key = span.first === span.last ? "modules.code.stepLine" : "modules.code.stepLines";
  return { mark: { first: span.first, last: span.last }, text: t(key, { step, first: span.first, last: span.last }) };
}

/** Generated-code tab: the code of the state chosen in the steps column, editable on the current state. */
function GeneratedView({ dataset, at }: { dataset: DatasetEntry; at: number | null }) {
  const { t } = useTranslation();
  const code = useDatasetCode(dataset, at);
  const [dialog, setDialog] = useState<"script" | "notebook" | null>(null);
  const { copied, copy } = useCopy();
  const generated = code.generated;
  const language = code.languages.find((item) => item.id === generated?.language);
  const label = generated
    ? t("code.editorLabel", { language: generated.label, dataset: dataset.name })
    : t("modules.code.title");
  const lines = chosenStepLines(t, dataset, at, generated, Boolean(code.draft));
  const notebook = Boolean(language?.notebook);
  return (
    <>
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
          className={buttons.button}
          disabled={!generated?.code || !language || !notebook}
          title={language && !notebook ? t("code.notebookUnavailable", { language: language.label }) : undefined}
          onClick={() => setDialog("notebook")}
        >
          <NotebookPen size={14} aria-hidden="true" />
          {t("code.exportNotebook")}
        </button>
        <button type="button" className={buttons.primary} disabled={!code.text || !language} onClick={() => setDialog("script")}>
          <Save size={14} aria-hidden="true" />
          {t("code.saveScript")}
        </button>
      </div>
      <p className={styles.muted}>{t("code.independent")}</p>
      {copied && (
        <p role="status" className={styles.muted}>
          {copied === "ok" ? t("code.copied") : t("code.copyFailed")}
        </p>
      )}
      <CodeNotices code={code} viewed={at} />
      {lines.text && (
        <p className={styles.stepLines} data-testid="step-lines">
          {lines.mark && <span className={styles.stepLinesBar} aria-hidden="true" />}
          {lines.text}
        </p>
      )}
      <div className={styles.editor}>
        <CodeBody code={code} dataset={dataset} label={label} mark={lines.mark} />
      </div>
      {dialog === "script" && language && (
        <SaveScriptDialog
          code={code.text}
          language={language}
          datasetId={dataset.id}
          defaultName={dataset.name}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "notebook" && language && (
        <ExportNotebookDialog
          language={language}
          datasetId={dataset.id}
          at={at}
          defaultName={dataset.name}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

/** A project script in its tab: edited, saved back to its file and run in its own process. */
function ScriptView({ script }: { script: OpenScript }) {
  const { t } = useTranslation();
  const editScript = useCodeWorkspace((state) => state.editScript);
  const scriptSaved = useCodeWorkspace((state) => state.scriptSaved);
  const runTimeout = useCodeWorkspace((state) => state.runTimeout);
  const showRun = useCodeWorkspace((state) => state.showRun);
  const save = useSaveScript();
  const runScript = useRunScript();
  const runs = useRuns();
  const languages = useCodeLanguages();
  const { copied, copy } = useCopy();
  const [trustAsked, setTrustAsked] = useState<{ sha256: string; path: string } | null>(null);
  const dirty = script.code !== script.saved;
  const language = languages.data?.find((item) => item.id === script.language);
  const runnable = Boolean(language?.runnable);
  const running = Boolean(runs.data?.some((run) => run.script_id === script.id && run.status === "running"));

  /** Saves the edits; false when the file could not be written (the error is shown). */
  const submit = async () => {
    try {
      await save.mutateAsync({ name: script.name, language: script.language, code: script.code, overwrite: true });
      scriptSaved(script.id, script.code);
      return true;
    } catch {
      return false; // shown below
    }
  };

  /** Runs the saved file (saving the edits first); a script not trusted yet asks for confirmation. */
  const execute = async (trustSha256?: string) => {
    if (dirty && !(await submit())) return;
    try {
      const run = await runScript.mutateAsync({
        scriptId: script.id,
        timeout_seconds: runTimeout,
        ...(trustSha256 ? { trust_sha256: trustSha256 } : {}),
      });
      setTrustAsked(null);
      showRun(run.id);
    } catch (error) {
      if (error instanceof ApiError && error.code === "untrusted") {
        setTrustAsked({ sha256: String(error.details?.sha256 ?? ""), path: error.path ?? script.path });
      } else {
        setTrustAsked(null);
      }
    }
  };

  return (
    <>
      <div className={styles.bar}>
        <span className={styles.barLabel}>{t("code.scriptTitle")}</span>
        <span className={styles.scriptPath}>{script.path}</span>
        {dirty && <span className={styles.muted}>· {t("code.unsaved")}</span>}
        <span className={styles.spacer} />
        <button type="button" className={buttons.button} onClick={() => void copy(script.code)}>
          <Copy size={14} aria-hidden="true" />
          {t("code.copy")}
        </button>
        <button type="button" className={buttons.button} disabled={!dirty || save.isPending} onClick={() => void submit()}>
          <Save size={14} aria-hidden="true" />
          {t("code.saveScriptFile")}
        </button>
        <button
          type="button"
          className={buttons.primary}
          disabled={!runnable || running || runScript.isPending || save.isPending}
          onClick={() => void execute()}
        >
          <Play size={14} aria-hidden="true" />
          {running ? t("runs.running") : dirty ? t("runs.saveAndRun") : t("runs.run")}
        </button>
      </div>
      {language && !runnable && (
        <p className={styles.muted}>{t(script.language === "r" ? "runs.rMissing" : "runs.notRunnable")}</p>
      )}
      {runnable && <p className={styles.muted}>{t("runs.where", { limit: limitText(t, runTimeout) })}</p>}
      {save.isError && (
        <p role="alert" className={styles.alert}>
          {errorText(t, save.error)}
        </p>
      )}
      {runScript.isError && !(runScript.error instanceof ApiError && runScript.error.code === "untrusted") && (
        <p role="alert" className={styles.alert}>
          {errorText(t, runScript.error)}
        </p>
      )}
      {copied && (
        <p role="status" className={styles.muted}>
          {copied === "ok" ? t("code.copied") : t("code.copyFailed")}
        </p>
      )}
      <div className={styles.editor}>
        <CodeEditor
          value={script.code}
          language={script.language}
          label={t("code.scriptLabel", { path: script.path })}
          onChange={(code) => editScript(script.id, code)}
        />
      </div>
      {trustAsked && (
        <TrustDialog
          name={script.name}
          path={trustAsked.path}
          pending={runScript.isPending}
          onCancel={() => setTrustAsked(null)}
          onConfirm={() => void execute(trustAsked.sha256)}
        />
      )}
    </>
  );
}

/**
 * Console of the Code module: the output of the last run started here (polled while it runs), how it ended,
 * Cancel while it runs. Folded to a bar it still says how the run is going.
 */
function ConsoleDrawer() {
  const { t } = useTranslation();
  const runId = useCodeWorkspace((state) => state.consoleRun);
  const open = useCodeWorkspace((state) => state.consoleOpen);
  const setConsoleOpen = useCodeWorkspace((state) => state.setConsoleOpen);
  const run = useRun(runId).data;
  const cancel = useCancelRun();
  const output = useRef<HTMLPreElement>(null);
  // follow the newest output unless the user scrolled up to read (then stay there)
  const follow = useRef(true);
  const text = run?.output ?? "";
  const status = run?.status;

  useEffect(() => {
    follow.current = true; // another run: start at its end
  }, [runId]);

  useEffect(() => {
    const element = output.current;
    if (element && follow.current) element.scrollTop = element.scrollHeight;
  }, [text, status, open]);

  if (!runId || !run) return null;
  if (!open) {
    return (
      <div className={styles.consoleBar}>
        <button type="button" className={styles.toggle} onClick={() => setConsoleOpen(true)}>
          <SquareTerminal size={14} aria-hidden="true" />
          {t("runs.showConsole")}
        </button>
        <span className={styles.consoleName}>{run.name}</span>
        <RunStatusText run={run} />
      </div>
    );
  }
  const running = run.status === "running";
  return (
    <section className={styles.console} aria-labelledby="code-console-title">
      <div className={styles.consoleHeader}>
        <h2 id="code-console-title" className={styles.columnTitle}>
          {t("runs.console")}
        </h2>
        <span className={styles.consoleName}>{run.name}</span>
        <RunStatusText run={run} />
        <span className={styles.spacer} />
        {running && (
          <button
            type="button"
            className={buttons.danger}
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(run.id)}
          >
            <Square size={14} aria-hidden="true" />
            {t("runs.cancel")}
          </button>
        )}
        <button
          type="button"
          className={buttons.icon}
          aria-label={t("runs.hideConsole")}
          title={t("runs.hideConsole")}
          onClick={() => setConsoleOpen(false)}
        >
          <PanelBottomClose size={14} aria-hidden="true" />
        </button>
      </div>
      {run.truncated && <p className={styles.muted}>{t("runs.truncated", { log: run.log })}</p>}
      <pre
        ref={output}
        className={styles.consoleOutput}
        role="log"
        aria-label={t("runs.outputOf", { name: run.name })}
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget;
          follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
        }}
      >
        {text || t("runs.noOutput")}
      </pre>
      {!running && <p className={`${styles.muted} ${styles.consoleLog}`}>{t("runs.log", { log: run.log })}</p>}
    </section>
  );
}

/** Editor tabs: the generated code of the active dataset, then the open scripts (arrow keys move between them). */
function EditorTabs({ dataset }: { dataset: DatasetEntry }) {
  const { t } = useTranslation();
  const scripts = useCodeWorkspace((state) => state.scripts);
  const active = useCodeWorkspace((state) => state.active);
  const activate = useCodeWorkspace((state) => state.activate);
  const closeScript = useCodeWorkspace((state) => state.closeScript);
  const tabs: { id: CodeTabId; label: string; script?: OpenScript }[] = [
    { id: "generated", label: t("modules.code.generatedTab", { dataset: dataset.name }) },
    ...scripts.map((script) => ({ id: scriptTab(script.id), label: script.name, script })),
  ];
  const domId = (id: CodeTabId) => `code-tab-${id.replace(":", "-")}`;
  const move = (from: CodeTabId, step: number) => {
    const index = tabs.findIndex((tab) => tab.id === from);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    activate(next.id);
    document.getElementById(domId(next.id))?.focus();
  };
  return (
    <div className={styles.tabs} role="tablist" aria-label={t("modules.code.tabs")}>
      {tabs.map((tab) => {
        const dirty = Boolean(tab.script && tab.script.code !== tab.script.saved);
        const selected = tab.id === active;
        return (
          <div key={tab.id} className={selected ? `${styles.tabItem} ${styles.selected}` : styles.tabItem}>
            <button
              type="button"
              role="tab"
              id={domId(tab.id)}
              aria-selected={selected}
              aria-controls="code-tabpanel"
              tabIndex={selected ? 0 : -1}
              className={styles.tab}
              title={tab.script?.path}
              onClick={() => activate(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") move(tab.id, 1);
                else if (event.key === "ArrowLeft") move(tab.id, -1);
              }}
            >
              <FileCode2 size={14} aria-hidden="true" />
              <span className={styles.tabLabel}>{tab.label}</span>
              {dirty && (
                <>
                  <span className={styles.dirty} aria-hidden="true">
                    •
                  </span>
                  <span className="visually-hidden">, {t("code.unsaved")}</span>
                </>
              )}
            </button>
            {tab.script && (
              <button
                type="button"
                className={styles.tabClose}
                aria-label={t("modules.code.closeTab", { name: tab.label })}
                title={dirty ? t("modules.code.closeDirty") : t("modules.code.closeTab", { name: tab.label })}
                onClick={() => closeScript(tab.script!.id)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The Code module: steps | code | data preview, for the dataset active in the workspace. */
export function CodeModule() {
  const { t } = useTranslation();
  const dataset = useActiveDataset();
  const [at, setAt] = useShownState(dataset);
  const scripts = useCodeWorkspace((state) => state.scripts);
  const active = useCodeWorkspace((state) => state.active);
  const previewOpen = useCodeWorkspace((state) => state.previewOpen);
  const setPreviewOpen = useCodeWorkspace((state) => state.setPreviewOpen);
  const show = useWorkspaceDialogs((state) => state.show);

  if (!dataset) {
    return (
      <div className={styles.emptyState}>
        <h1 className={styles.title}>{t("modules.code.emptyTitle")}</h1>
        <p className={styles.muted}>{t("modules.code.emptyBody")}</p>
        <button type="button" className={`${buttons.primary} ${buttons.large}`} onClick={() => show({ kind: "import" })}>
          <FileUp size={16} aria-hidden="true" />
          {t("datasets.import")}
        </button>
      </div>
    );
  }

  const script = scripts.find((item) => scriptTab(item.id) === active);
  const activeTab: CodeTabId = script ? active : "generated";
  return (
    <div className={styles.module}>
      <div className={styles.header}>
        <h1 className={styles.title}>{dataset.name}</h1>
        {!previewOpen && (
          <button type="button" className={styles.toggle} onClick={() => setPreviewOpen(true)}>
            <PanelRightOpen size={14} aria-hidden="true" />
            {t("modules.code.showPreview")}
          </button>
        )}
      </div>
      <EditorTabs dataset={dataset} />
      <div className={previewOpen ? styles.columns : `${styles.columns} ${styles.noPreview}`}>
        <StepsColumn dataset={dataset} at={at} onSelect={setAt} />
        <div
          id="code-tabpanel"
          role="tabpanel"
          aria-labelledby={`code-tab-${activeTab.replace(":", "-")}`}
          className={styles.code}
        >
          {script ? <ScriptView key={script.id} script={script} /> : <GeneratedView dataset={dataset} at={at} />}
        </div>
        {previewOpen && <PreviewColumn dataset={dataset} at={at} onHide={() => setPreviewOpen(false)} />}
      </div>
      <ConsoleDrawer />
    </div>
  );
}
