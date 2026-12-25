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
import { useCodeLanguages, usePipelineCode, usePipelinePreview, useSaveScript } from "../../api/code";
import { useActiveDataset, useDatasetIssue, useDatasetPreview } from "../../api/datasets";
import { useProject } from "../../api/projects";
import { useCancelRun, useRun, useRunScript, useRuns } from "../../api/runs";
import { useSample } from "../../api/samples";
import { WHOLE } from "../../api/workflowCode";
import type { CellValue, DatasetEntry, GeneratedCode, PipelineEntry, StepIssue } from "../../api/types";
import codeStyles from "../../code/Code.module.css";
import { CodeBody, CodeNotices, LanguageSelect, useCopy } from "../../code/parts";
import { limitText, RunStatusText, TrustDialog } from "../../code/RunParts";
import { ExportNotebookDialog, SaveScriptDialog } from "../../code/SaveScriptDialog";
import { functionTab, scriptTab, useCodeWorkspace, type CodeTabId, type OpenScript } from "../../code/store";
import { targetKey, targetName, useCode, useCodeTarget, type CodeTarget } from "../../code/useCode";
import { ReviewButton } from "../../code/ReviewDialog";
import { errorText } from "../../i18n/errors";
import { StepComment } from "../../operations/StepComment";
import { useStepTitle, type TitledStep } from "../../operations/titles";
import buttons from "../../ui/buttons.module.css";
import { CodeEditor } from "../../ui/CodeEditor";
import { useSampleText } from "../../workspace/sampleDraft";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./CodeModule.module.css";
import { FunctionView } from "./FunctionView";
import { useWorkflowChoice, WorkflowSource } from "./WorkflowSource";

const PREVIEW_ROWS = 50;

/** The state shown for the target: the steps included, ``null`` for the last state (clamped to ``count``). */
function useShownState(key: string, count: number): [number | null, (at: number | null) => void] {
  const stored = useCodeWorkspace((state) => (key ? state.at[key] : undefined));
  const setAt = useCodeWorkspace((state) => state.setAt);
  const at = stored === undefined || stored === null || !key || stored >= count ? null : stored;
  return [at, (value) => key && setAt(key, value)];
}

/** A step as the steps column lists it. */
interface StepItem extends TitledStep {
  key: string;
  enabled: boolean;
  /** Its description (Markdown). */
  comment?: string;
}

interface StepsColumnProps {
  items: StepItem[];
  /** Label of position 0 (the source as read). */
  sourceLabel: string;
  issue: StepIssue | null;
  at: number | null;
  onSelect: (at: number | null) => void;
  /** The steps are still loading (a pipeline's come with its code). */
  loading?: boolean;
}

/** Steps column: the source, then each step; choosing one shows the code and the data after it. */
function StepsColumn({ items, sourceLabel, issue, at, onSelect, loading = false }: StepsColumnProps) {
  const { t } = useTranslation();
  const title = useStepTitle();
  const count = items.length;
  // position k = the state after k steps; the last one is the current state
  const selected = at ?? count;
  const choose = (k: number) => onSelect(k >= count ? null : k);
  return (
    <nav className={styles.steps} aria-label={t("modules.code.steps")}>
      <h2 className={styles.columnTitle}>{t("modules.code.steps")}</h2>
      <ol className={styles.stepList}>
        {[null, ...items].map((step, k) => {
          const failing = issue !== null && step !== null && issue.index === k - 1;
          const notRun = issue !== null && step !== null && k - 1 > issue.index;
          const label = step === null ? sourceLabel : title(step);
          return (
            <li key={step?.key ?? "source"}>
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
              {step?.comment && <StepComment comment={step.comment} step={label} />}
            </li>
          );
        })}
      </ol>
      {loading && <p className={styles.muted}>{t("modules.code.loadingSteps")}</p>}
    </nav>
  );
}

/** The dataset's history in the steps column. */
function DatasetSteps({ dataset, at, onSelect }: { dataset: DatasetEntry; at: number | null;
                                                   onSelect: (at: number | null) => void }) {
  const { t } = useTranslation();
  const here = useDatasetIssue(dataset);
  const everyRow = useSample(dataset)?.full?.issue ?? null; // the code is generated with every row
  const issue = here ?? everyRow;
  const items = dataset.steps.map((step) => ({ ...step, key: step.id }));
  return <StepsColumn items={items} sourceLabel={t("modules.code.source")} issue={issue} at={at} onSelect={onSelect} />;
}

/** The pipeline's steps in the steps column (they come with its code; every step of a pipeline runs). */
function PipelineSteps({ pipeline, dataset, at, onSelect }: { pipeline: PipelineEntry; dataset: DatasetEntry;
                                                             at: number | null; onSelect: (at: number | null) => void }) {
  const { t } = useTranslation();
  const language = useCodeWorkspace((state) => state.language);
  const code = usePipelineCode(pipeline, dataset, language, at);
  const data = code.data?.pipeline_id === pipeline.id && code.data.dataset_id === dataset.id ? code.data : undefined;
  const items = (data?.pipeline_steps ?? []).map((step, index) => ({
    ...step, key: `${index}:${step.function}`, enabled: true,
  }));
  return (
    <StepsColumn
      items={items}
      sourceLabel={t("modules.code.pipelineSource", { dataset: dataset.name })}
      issue={data?.issue ?? null}
      at={at}
      onSelect={onSelect}
      loading={!data && !code.isError}
    />
  );
}

const cellText = (value: CellValue | undefined) => (value === null || value === undefined ? "" : String(value));

/** Preview column: the first rows of the target in the state chosen in the steps column. */
function PreviewColumn({ target, at, onHide }: { target: CodeTarget; at: number | null; onHide: () => void }) {
  const { t, i18n } = useTranslation();
  const pipeline = target.kind === "pipeline" ? target.pipeline : null;
  const datasetPreview = useDatasetPreview(pipeline ? null : target.dataset.id, at);
  const pipelinePreview = usePipelinePreview(pipeline, target.dataset, at, PREVIEW_ROWS);
  const preview = pipeline ? pipelinePreview : datasetPreview;
  const sample = useSample(target.dataset);
  const describe = useSampleText();
  const ready =
    preview.isSuccess && preview.data.dataset_id === target.dataset.id && (preview.data.at ?? null) === at &&
    (preview.data.pipeline_id ?? null) === (pipeline?.id ?? null);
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
        <div role="alert" className={styles.muted}>
          <p>{errorText(t, preview.error)}</p>
          <ReviewButton error={preview.error} />
        </div>
      )}
      {!ready && !preview.isError && <p className={styles.muted}>{t("modules.code.loadingPreview")}</p>}
      {ready && (
        <>
          <p className={styles.muted}>
            {t("modules.code.previewShape", {
              rows: new Intl.NumberFormat(i18n.language).format(preview.data.total_rows),
              columns: preview.data.total_columns,
              shown: Math.min(PREVIEW_ROWS, preview.data.rows.length),
            })}
          </p>
          {sample && <p className={styles.muted}>{t("modules.code.previewSample", { sample: describe(sample) })}</p>}
          <div className={styles.previewTable}>
            <table aria-label={t("modules.code.previewTable", { dataset: targetName(target) })}>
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
 * when Core does not report lines. ``steps``: the target's steps (whether each one runs).
 */
function chosenStepLines(t: TFunction, steps: { enabled: boolean }[],
                         at: number | null, generated: GeneratedCode | undefined, edited: boolean) {
  const index = (at ?? steps.length) - 1;
  if (!generated?.code || !generated.spans || edited || index < 0) return { mark: null, text: null };
  if (generated.issue && index >= generated.issue.index) return { mark: null, text: null };  // notices say it
  const step = index + 1;
  const span = generated.spans.find((item) => item.index === index);
  if (!span) {
    const disabled = steps[index] && !steps[index].enabled;
    return { mark: null, text: t(disabled ? "modules.code.stepDisabledNoLines" : "modules.code.stepNoLines", { step }) };
  }
  const key = span.first === span.last ? "modules.code.stepLine" : "modules.code.stepLines";
  return { mark: { first: span.first, last: span.last }, text: t(key, { step, first: span.first, last: span.last }) };
}

/** Generated-code tab: the code of the state chosen in the steps column, editable on the last state. */
function GeneratedView({ target, at }: { target: CodeTarget; at: number | null }) {
  const { t } = useTranslation();
  const code = useCode(target, at);
  const [dialog, setDialog] = useState<"script" | "notebook" | null>(null);
  const { copied, copy } = useCopy();
  const generated = code.generated;
  const language = code.languages.find((item) => item.id === generated?.language);
  const name = targetName(target);
  const label = generated ? t("code.editorLabel", { language: generated.label, dataset: name }) : t("modules.code.title");
  const steps =
    target.kind === "pipeline"
      ? (generated?.pipeline_steps ?? []).map((step) => ({ ...step, enabled: true }))
      : target.dataset.steps;
  const lines = chosenStepLines(t, steps, at, generated, Boolean(code.draft));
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
      <CodeNotices code={code} viewed={at} steps={steps} />
      {lines.text && (
        <p className={styles.stepLines} data-testid="step-lines">
          {lines.mark && <span className={styles.stepLinesBar} aria-hidden="true" />}
          {lines.text}
        </p>
      )}
      <div className={styles.editor}>
        <CodeBody code={code} name={name} label={label} mark={lines.mark} />
      </div>
      {dialog === "script" && language && (
        <SaveScriptDialog
          code={code.text}
          language={language}
          datasetId={target.dataset.id}
          defaultName={name}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "notebook" && language && (
        <ExportNotebookDialog
          language={language}
          datasetId={target.dataset.id}
          pipelineId={target.kind === "pipeline" ? target.pipeline.id : undefined}
          at={at}
          defaultName={name}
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

interface EditorTab {
  id: CodeTabId;
  label: string;
  path?: string;
  dirty?: boolean;
  close?: () => void;
}

/** Editor tabs: the generated code of the target (``name``; none without data), the open scripts and the functions of
 *  the user. Arrow keys move between them and Delete closes one (WAI-ARIA's tabs pattern): the tablist holds only tabs,
 *  so each tab's X is for the mouse. */
function EditorTabs({ name }: { name: string | null }) {
  const { t } = useTranslation();
  const scripts = useCodeWorkspace((state) => state.scripts);
  const active = useCodeWorkspace((state) => state.active);
  const activate = useCodeWorkspace((state) => state.activate);
  const closeScript = useCodeWorkspace((state) => state.closeScript);
  const functions = useOpenFunctions();
  const closeFunction = useCodeWorkspace((state) => state.closeFunction);
  const tabs: EditorTab[] = [
    ...(name === null ? [] : [{ id: "generated" as const, label: t("modules.code.generatedTab", { dataset: name }) }]),
    ...(name === null ? [] : scripts).map((script) => ({
      id: scriptTab(script.id), label: script.name, path: script.path, dirty: script.code !== script.saved,
      close: () => closeScript(script.id),
    })),
    ...functions.map((fn) => ({
      id: functionTab(fn.id),
      label: `${fn.name ?? t("own.newTab")}${fn.scope === "library" ? ` (${t("own.inLibraryTab")})` : ""}`,
      dirty: fn.code !== fn.saved,
      close: () => closeFunction(fn.id),
    })),
  ];
  const domId = (id: CodeTabId) => `code-tab-${id.replace(":", "-")}`;
  // the tab to focus once the one closed with Delete has left the page
  const focusNext = useRef<CodeTabId | null>(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    document.getElementById(domId(focusNext.current))?.focus();
    focusNext.current = null;
  });
  const closeWithKey = (tab: EditorTab) => {
    const index = tabs.findIndex((item) => item.id === tab.id);
    const next = tabs[index + 1] ?? tabs[index - 1];
    tab.close!();
    if (next) {
      activate(next.id);
      focusNext.current = next.id;
    }
  };
  const move = (from: CodeTabId, step: number) => {
    const index = tabs.findIndex((tab) => tab.id === from);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    activate(next.id);
    document.getElementById(domId(next.id))?.focus();
  };
  return (
    <div className={styles.tabs} role="tablist" aria-label={t("modules.code.tabs")}>
      {tabs.map((tab) => {
        const dirty = Boolean(tab.dirty);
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
              title={tab.path}
              aria-keyshortcuts={tab.close ? "Delete" : undefined}
              aria-describedby={tab.close ? (dirty ? "code-tab-close-dirty" : "code-tab-close") : undefined}
              onClick={() => activate(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") move(tab.id, 1);
                else if (event.key === "ArrowLeft") move(tab.id, -1);
                else if (event.key === "Delete" && tab.close) {
                  event.preventDefault();
                  closeWithKey(tab);
                }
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
            {tab.close && (
              <button
                type="button"
                className={styles.tabClose}
                tabIndex={-1}
                aria-hidden="true"
                aria-label={t("modules.code.closeTab", { name: tab.label })}
                title={dirty ? t("modules.code.closeDirty") : t("modules.code.closeTab", { name: tab.label })}
                onClick={tab.close}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
      <span id="code-tab-close" hidden>
        {t("modules.code.closeKey")}
      </span>
      <span id="code-tab-close-dirty" hidden>
        {t("modules.code.closeKeyDirty")}
      </span>
    </div>
  );
}

const WORKFLOW = "workflow:";

/**
 * Source of the generated code: the active dataset's steps (none without data), a project pipeline, applied to the
 * source file of a dataset chosen next to it (the active one at first), or a workflow. Only shown when the project has
 * pipelines or workflows.
 */
function SourcePicker({ active, target, workflow }: {
  active: DatasetEntry | null; target: CodeTarget | null; workflow: string | null;
}) {
  const { t } = useTranslation();
  const project = useProject();
  const setCodeSource = useCodeWorkspace((state) => state.setCodeSource);
  const showWorkflow = useCodeWorkspace((state) => state.showWorkflow);
  const setPipelineDataset = useCodeWorkspace((state) => state.setPipelineDataset);
  const activate = useCodeWorkspace((state) => state.activate);
  const pipelines = active ? project.data?.manifest.pipelines ?? [] : []; // they are applied to data
  const datasets = project.data?.manifest.datasets ?? [];
  const workflows = project.data?.manifest.workflows ?? [];
  if (pipelines.length === 0 && workflows.length === 0) return null;
  const pipeline = workflow === null && target?.kind === "pipeline" ? target : null;
  return (
    <div className={styles.origin}>
      <label className={styles.barLabel} htmlFor="code-origin">
        {t("modules.code.origin")}
      </label>
      <select
        id="code-origin"
        className={codeStyles.select}
        value={workflow !== null ? WORKFLOW + workflow : pipeline?.pipeline.id ?? ""}
        onChange={(event) => {
          const { value } = event.target;
          if (value.startsWith(WORKFLOW)) return showWorkflow({ id: value.slice(WORKFLOW.length), part: WHOLE });
          setCodeSource(value || null);
          activate("generated"); // the code of the new source is what the user wants to see
        }}
      >
        <option value="">{active ? t("modules.code.originDataset", { name: active.name }) : t("pipeline.noDataset")}</option>
        {pipelines.length > 0 && (
          <optgroup label={t("modules.code.originPipelines")}>
            {pipelines.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name ?? item.path}
              </option>
            ))}
          </optgroup>
        )}
        {workflows.length > 0 && (
          <optgroup label={t("modules.code.originWorkflows")}>
            {workflows.map((item) => <option key={item.id} value={WORKFLOW + item.id}>{item.name}</option>)}
          </optgroup>
        )}
      </select>
      {pipeline && (
        <>
          <label className={styles.barLabel} htmlFor="code-applied-to">
            {t("modules.code.appliedTo")}
          </label>
          <select
            id="code-applied-to"
            className={codeStyles.select}
            value={pipeline.dataset.id}
            onChange={(event) => setPipelineDataset(pipeline.pipeline.id, event.target.value)}
          >
            {datasets.map((dataset) => (
              <option key={dataset.id} value={dataset.id}>
                {dataset.name}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}

/** The functions of the user open in tabs, without the ones of another project opened before. */
function useOpenFunctions() {
  const project = useProject().data?.manifest.id;
  const functions = useCodeWorkspace((state) => state.functions);
  return functions.filter((fn) => fn.project === null || fn.project === project);
}

/** The Code module: steps | code | data preview, for the active dataset or a project pipeline applied to one; or the steps
 *  and the code of a workflow. */
export function CodeModule() {
  const { t } = useTranslation();
  const dataset = useActiveDataset();
  const target = useCodeTarget(dataset);
  const count = !target ? 0 : target.kind === "pipeline" ? target.pipeline.steps ?? Number.MAX_SAFE_INTEGER
    : target.dataset.steps.length;
  const [at, setAt] = useShownState(target ? targetKey(target) : "", count);
  const scripts = useCodeWorkspace((state) => state.scripts);
  const active = useCodeWorkspace((state) => state.active);
  const previewOpen = useCodeWorkspace((state) => state.previewOpen);
  const setPreviewOpen = useCodeWorkspace((state) => state.setPreviewOpen);
  const show = useWorkspaceDialogs((state) => state.show);
  const project = useProject().data;
  const flow = useWorkflowChoice();
  const shownName = flow ? flow.entry.name : target ? targetName(target) : null;

  const fn = useOpenFunctions().find((item) => functionTab(item.id) === active);

  if (fn) {
    return (
      <div className={styles.module}>
        <div className={styles.header}>
          <h1 className={styles.title}>{shownName ?? t("modules.code.title")}</h1>
        </div>
        <EditorTabs name={shownName} />
        <div
          id="code-tabpanel"
          role="tabpanel"
          aria-labelledby={`code-tab-${active.replace(":", "-")}`}
          className={styles.functionPanel}
        >
          <FunctionView key={fn.id} fn={fn} dataset={dataset} />
        </div>
      </div>
    );
  }

  const script = scripts.find((item) => scriptTab(item.id) === active);
  const activeTab: CodeTabId = script ? active : "generated";
  const tab = `code-tab-${activeTab.replace(":", "-")}`;

  if (flow && project) {
    return (
      <div className={styles.module}>
        <div className={styles.header}>
          <h1 className={styles.title}>{flow.entry.name}</h1>
          <SourcePicker active={dataset} target={target} workflow={flow.entry.id} />
        </div>
        <EditorTabs name={flow.entry.name} />
        <WorkflowSource
          key={flow.entry.id}
          project={project}
          entry={flow.entry}
          part={flow.part}
          script={script ? <ScriptView key={script.id} script={script} /> : null}
          tab={tab}
        />
        <ConsoleDrawer />
      </div>
    );
  }

  if (!dataset || !target) {
    return (
      <div className={styles.emptyState}>
        <h1 className={styles.title}>{t("modules.code.emptyTitle")}</h1>
        <p className={styles.muted}>{t("modules.code.emptyBody")}</p>
        <button type="button" className={`${buttons.primary} ${buttons.large}`} onClick={() => show({ kind: "import" })}>
          <FileUp size={16} aria-hidden="true" />
          {t("datasets.import")}
        </button>
        <SourcePicker active={null} target={null} workflow={null} />
      </div>
    );
  }

  const name = targetName(target);
  return (
    <div className={styles.module}>
      <div className={styles.header}>
        <h1 className={styles.title}>{name}</h1>
        <SourcePicker active={dataset} target={target} workflow={null} />
        {!previewOpen && (
          <button type="button" className={styles.toggle} onClick={() => setPreviewOpen(true)}>
            <PanelRightOpen size={14} aria-hidden="true" />
            {t("modules.code.showPreview")}
          </button>
        )}
      </div>
      {target.kind === "pipeline" && (
        <p className={`${styles.muted} ${styles.pipelineNote}`}>
          {t("modules.code.pipelineNote", { pipeline: name, dataset: target.dataset.name })}
        </p>
      )}
      <EditorTabs name={name} />
      <div className={previewOpen ? styles.columns : `${styles.columns} ${styles.noPreview}`}>
        {target.kind === "pipeline" ? (
          <PipelineSteps pipeline={target.pipeline} dataset={target.dataset} at={at} onSelect={setAt} />
        ) : (
          <DatasetSteps dataset={target.dataset} at={at} onSelect={setAt} />
        )}
        <div
          id="code-tabpanel"
          role="tabpanel"
          aria-labelledby={tab}
          className={styles.code}
        >
          {script ? <ScriptView key={script.id} script={script} /> : <GeneratedView target={target} at={at} />}
        </div>
        {previewOpen && <PreviewColumn target={target} at={at} onHide={() => setPreviewOpen(false)} />}
      </div>
      <ConsoleDrawer />
    </div>
  );
}
