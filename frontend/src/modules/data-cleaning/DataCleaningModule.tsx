import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { AlertTriangle, ChevronDown, FileUp, History, LoaderCircle, Redo2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import { MACRO, OWN_FUNCTION, useOwnOperations, useReadFunction, useReadMacro, useRetrySteps } from "../../api/custom";
import { useActiveDataset, useDatasetIssue, useDatasetPreview, useRedo, useUndo } from "../../api/datasets";
import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import { useSample } from "../../api/samples";
import { ReviewButton } from "../../code/ReviewDialog";
import { errorText, issueText } from "../../i18n/errors";
import { definitionOf, type OwnVersion } from "../../operations/own";
import operationStyles from "../../operations/OperationForm.module.css";
import { useStepTitle } from "../../operations/titles";
import buttons from "../../ui/buttons.module.css";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./DataCleaningModule.module.css";
import { DataTable, type TableAction } from "./DataTable";
import { BranchDialog } from "./BranchDialog";
import { CLEANING_PANEL_ID, cleaningTabId, ModuleTabs, useShownTab } from "./ModuleTabs";
import profileStyles from "../../ui/Profile.module.css";
import { ProfileView, SchemaView } from "./ProfileViews";
import edgeStyles from "./EdgeNotice.module.css";
import { FallbackNotice } from "./FallbackNotice";
import { LinkNotice } from "./LinkNotice";
import { SampleNotice } from "./SampleNotice";
import { ChangeSource } from "./ChangeSource";
import { CommentDialog } from "./CommentDialog";
import { useBranchDialog, useCommentDialog, useStepEditor } from "./history";
import { useHistoryView, useViewedStep } from "../../workspace/historyView";
import type { DatasetEntry, DatasetPreview, Operation, Step, StepIssue } from "../../api/types";
import { OperationDialog } from "./OperationDialog";
import { OwnMenu } from "./OwnMenu";
import { menuGroups, type MenuId } from "./operations/menus";

const MENUS: MenuId[] = ["clean", "transform", "combine"];

/** Keys typed in a field or inside a dialog keep their own meaning (Ctrl+Z in a text box undoes the typing). */
function isOwnShortcut(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  if (target?.closest("input, textarea, select, [contenteditable=true]")) return true;
  return Boolean(document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]'));
}

/** The modal of a recorded step opened from the steps panel, on the columns of the state before it. */
function EditStepDialog({ dataset, stepId, onClose }: { dataset: DatasetEntry; stepId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const operations = useOperations(i18n.language);
  const index = dataset.steps.findIndex((step) => step.id === stepId);
  const step = index >= 0 ? dataset.steps[index] : undefined;
  const before = useDatasetPreview(step ? dataset.id : null, index);
  const operation = operations.data?.find((item) => item.name === step?.function);
  const own = step?.function === OWN_FUNCTION || step?.function === MACRO;
  useEffect(() => {
    if (!step) onClose(); // removed or undone meanwhile
  }, [step, onClose]);
  if (!step || (!operation && !own)) return null;
  if (before.isError) {
    return (
      <p role="alert" className={styles.problem}>
        {errorText(t, before.error)}
      </p>
    );
  }
  if (!before.isSuccess || (before.data.at ?? null) !== index) return null;
  if (own) {
    return <EditOwnDialog dataset={dataset} step={step} index={index} before={before.data} onClose={onClose} />;
  }
  return (
    <OperationDialog
      operation={operation!}
      dataset={dataset}
      columns={before.data.columns}
      edit={{ step, index }}
      onClose={onClose}
    />
  );
}

/**
 * A recorded step that runs a function or a macro of the user: the form is the one of the version the step carries,
 * which it keeps. When the project has another one, the user can take it here.
 */
function EditOwnDialog({ dataset, step, index, before, onClose }: {
  dataset: DatasetEntry; step: Step; index: number; before: DatasetPreview; onClose: () => void;
}) {
  const { t } = useTranslation();
  const own = useOwnOperations().data;
  const macro = step.function === MACRO;
  const ofFunction = useReadFunction(macro ? null : String(step.kwargs.source ?? ""));
  const ofMacro = useReadMacro(macro ? step.kwargs.definition ?? {} : null);
  const reading = macro ? ofMacro : ofFunction;
  const [latest, setLatest] = useState(false);
  const used = own?.steps[step.id];
  const item = used?.outdated
    ? own?.project.find((entry) => entry.name === used.name && entry.type === used.type) : undefined;
  const current = item ? definitionOf(item) : null;
  const error = reading.error ? errorText(t, reading.error) : reading.data?.error?.message;
  if (error) {
    return (
      <p role="alert" className={styles.problem}>
        {error}
      </p>
    );
  }
  const recorded = reading.data?.operation;
  if (!recorded) return null;
  const version: OwnVersion = latest && current ? { definition: current, pinned: false } : { definition: recorded, pinned: true };
  return (
    <OperationDialog
      key={version.definition.sha256}
      operation={version.definition}
      own={version}
      engine={before.engine}
      dataset={dataset}
      columns={before.columns}
      edit={{ step, index }}
      onClose={onClose}
      notice={
        current && (
          <div className={`${operationStyles.notice} ${operationStyles.version}`}>
            <span>{t(latest ? "own.usesCurrent" : "own.usesEarlier")}</span>
            <button type="button" className={buttons.button} onClick={() => setLatest(!latest)}>
              {t(latest ? "own.keepEarlier" : "own.takeCurrent")}
            </button>
          </div>
        )
      }
    />
  );
}

/** Over the views of a dataset with a step that fails, or that waits for the user to allow its code. */
function IssueBanner({ dataset, issue }: { dataset: DatasetEntry; issue: StepIssue }) {
  const { t } = useTranslation();
  const stepTitle = useStepTitle();
  const retry = useRetrySteps();
  const waits = issue.code === "untrusted_code";
  const stopped = issue.code === "function_cancelled" || issue.code === "function_timed_out";
  const traceback = issue.code === "function_failed" ? String(issue.details?.traceback ?? "") : "";
  return (
    <div className={styles.issueBanner} role="alert">
      <p className={styles.issueBannerTitle}>
        <AlertTriangle size={16} aria-hidden="true" />
        {t(waits ? "own.issueTitle" : "steps.issueTitle", {
          n: issue.index + 1, title: stepTitle(dataset.steps[issue.index] ?? issue),
        })}
      </p>
      <p className={styles.issueBannerBody}>
        {waits ? t("own.issueBody") : <span className={styles.issueBannerMessage}>{issueText(t, issue)}</span>}
      </p>
      {traceback && (
        <details className={styles.traceback}>
          <summary>{t("own.traceback")}</summary>
          <pre>{traceback}</pre>
        </details>
      )}
      <p className={styles.issueBannerBody}>{t(waits ? "own.issueHint" : "steps.issueHint", { n: issue.index })}</p>
      {(waits || stopped) && (
        <p className={styles.issueBannerBody}>
          <ReviewButton error={issue} />
          {stopped && (
            <button
              type="button"
              className={buttons.button}
              disabled={retry.isPending}
              onClick={() => retry.mutate(dataset.id)}
            >
              {t("own.retry")}
            </button>
          )}
        </p>
      )}
    </div>
  );
}

export function DataCleaningModule() {
  const { t, i18n } = useTranslation();
  const dataset = useActiveDataset();
  const operations = useOperations(i18n.language);
  const viewed = useViewedStep(dataset);
  const backToEnd = useHistoryView((state) => state.backToEnd);
  const preview = useDatasetPreview(dataset?.id, viewed);
  const project = useProject();
  const undo = useUndo();
  const redo = useRedo();
  const show = useWorkspaceDialogs((state) => state.show);
  // the operation whose form is open: from a toolbar menu, or from the table's context menu (filled in)
  const [operation, setOperation] = useState<{
    operation: Operation; initial?: Record<string, unknown>; own?: OwnVersion;
  } | null>(null);
  const stepTitle = useStepTitle();
  const editing = useStepEditor((state) => state.editing);
  const closeEditor = useStepEditor((state) => state.close);
  const issue = useDatasetIssue(dataset);
  const sample = useSample(dataset);
  const { describing, close: closeComment } = useCommentDialog();
  const described = dataset?.steps.find((step) => step.id === describing?.stepId);
  const branching = useBranchDialog((state) => state.branching);
  const openBranch = useBranchDialog((state) => state.open);
  const closeBranch = useBranchDialog((state) => state.close);

  const tab = useShownTab();

  const viewing = viewed !== null;
  const busy = undo.isPending || redo.isPending;
  // with no change remembered (a reopened project), undo removes the last step
  const undoable = (project.data?.undo?.[dataset?.id ?? ""] ?? 0) > 0 || Boolean(dataset?.steps.length);
  const canUndo = Boolean(dataset && undoable && !viewing && !busy);
  const canRedo = Boolean(dataset && (project.data?.redo?.[dataset.id] ?? 0) > 0 && !viewing && !busy);
  const runUndo = () => dataset && canUndo && void undo.run(dataset.id).catch(() => undefined);
  const runRedo = () => dataset && canRedo && void redo.run(dataset.id).catch(() => undefined);
  const latest = useRef({ runUndo, runRedo });
  latest.current = { runUndo, runRedo };

  // Ctrl+Z undo; Ctrl+Y and Ctrl+Shift+Z redo (Cmd on macOS)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented || isOwnShortcut(event)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        latest.current.runUndo();
      } else if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        latest.current.runRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!dataset) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.title}>{t("modules.dataCleaning.emptyTitle")}</div>
        <p className={styles.intro}>{t("modules.dataCleaning.emptyBody")}</p>
        <button type="button" className={`${buttons.primary} ${buttons.large}`} onClick={() => show({ kind: "import" })}>
          <FileUp size={16} aria-hidden="true" />
          {t("datasets.import")}
        </button>
      </div>
    );
  }

  const ready = preview.isSuccess && preview.data.dataset_id === dataset.id && (preview.data.at ?? null) === viewed;
  // a failing step: no new step can go after it (the steps panel offers to fix it); from a state before it
  // (an earlier step being viewed) a step can still be inserted, replace the rest or start a new dataset
  const blocked = issue !== null && (viewed === null || viewed > issue.index);
  const historyError = undo.error ?? redo.error;
  const openAction = (action: TableAction) => {
    const found = operations.data?.find((item) => item.name === action.operation);
    if (found) setOperation({ operation: found, initial: action.kwargs });
  };

  return (
    <div className={styles.module}>
      <div className={styles.header}>
        <h1 className={styles.title}>{dataset.name}</h1>
        <div className={styles.toolbar} role="toolbar" aria-label={t("modules.dataCleaning.toolbar")}>
          <div className={styles.toolbarGroup}>
            <button
              type="button"
              className={styles.iconButton}
              aria-label={t("modules.dataCleaning.undo")}
              title={t("modules.dataCleaning.undo")}
              disabled={!canUndo}
              onClick={runUndo}
            >
              <Undo2 size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={styles.iconButton}
              aria-label={t("modules.dataCleaning.redo")}
              title={t("modules.dataCleaning.redo")}
              disabled={!canRedo}
              onClick={runRedo}
            >
              <Redo2 size={16} aria-hidden="true" />
            </button>
          </div>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger className={styles.menuTrigger}>
              <FileUp size={14} aria-hidden="true" />
              {t("modules.dataCleaning.menuImport")}
              <ChevronDown size={14} aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className={styles.menu} align="start" sideOffset={4}>
                <DropdownMenu.Item className={styles.menuItem} onSelect={() => show({ kind: "import" })}>
                  {t("modules.dataCleaning.importData")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={styles.menuItem}
                  disabled={!ready || viewing || blocked}
                  onSelect={() => show({ kind: "applyPipeline", datasetId: dataset.id })}
                >
                  {t("modules.dataCleaning.importPipeline")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={styles.menuItem}
                  disabled={!ready}
                  onSelect={() => show({ kind: "sample", datasetId: dataset.id })}
                >
                  {t("sample.menu")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={styles.menuItem}
                  disabled={!ready || viewing || blocked || !dataset.source}
                  onSelect={() => show({ kind: "readOptions", datasetId: dataset.id })}
                >
                  {t("readOptions.menu")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          {MENUS.map((menu) => {
            const groups = menuGroups(menu, operations.data ?? []);
            return (
              <DropdownMenu.Root key={menu}>
                <DropdownMenu.Trigger
                  className={styles.menuTrigger}
                  disabled={!ready || blocked || groups.length === 0}
                >
                  {t(`modules.dataCleaning.menu_${menu}`)}
                  <ChevronDown size={14} aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className={styles.menu} align="start" sideOffset={4}>
                    {groups.map((group, index) => [
                      index > 0 && <DropdownMenu.Separator key={`${group.category}-sep`} className={styles.menuSeparator} />,
                      <DropdownMenu.Group key={group.category}>
                        <DropdownMenu.Label className={styles.menuLabel}>{group.label}</DropdownMenu.Label>
                        {group.operations.map((operation) => (
                          <DropdownMenu.Item
                            key={operation.name}
                            className={styles.menuItem}
                            title={operation.description}
                            onSelect={() => setOperation({ operation })}
                          >
                            {operation.title}…
                          </DropdownMenu.Item>
                        ))}
                      </DropdownMenu.Group>,
                    ])}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            );
          })}
          <OwnMenu
            disabled={!ready || blocked}
            onChoose={(definition) => setOperation({ operation: definition, own: { definition, pinned: false } })}
            onCreate={dataset.steps.length ? () => show({ kind: "createMacro", datasetId: dataset.id }) : undefined}
          />
          <DropdownMenu.Root>
            <DropdownMenu.Trigger className={styles.menuTrigger}>
              {t("modules.dataCleaning.menu_export")}
              <ChevronDown size={14} aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className={styles.menu} align="end" sideOffset={4}>
                <DropdownMenu.Item
                  className={styles.menuItem}
                  disabled={!ready}
                  onSelect={() => show({ kind: "exportData", datasetId: dataset.id, at: viewed })}
                >
                  {t("modules.dataCleaning.exportData")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={styles.menuItem}
                  disabled={viewing || !dataset.steps.some((step) => step.enabled)}
                  onSelect={() => show({ kind: "savePipeline", datasetId: dataset.id })}
                >
                  {t("modules.dataCleaning.exportPipeline")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      <div className={styles.tabsRow}>
        <ModuleTabs />
        <div className={edgeStyles.notices}>
          <SampleNotice key={dataset.id} dataset={dataset} />
          <FallbackNotice key={`fallback-${dataset.id}`} dataset={dataset} />
          <LinkNotice key={`link-${dataset.id}`} dataset={dataset} />
        </div>
      </div>
      {viewing && (
        <div className={styles.viewing} role="status">
          <span className={styles.viewingTitle}>
            <History size={16} aria-hidden="true" />
            {viewed === 0
              ? t("modules.dataCleaning.viewingSource", { n: dataset.steps.length })
              : t("modules.dataCleaning.viewing", { k: viewed, n: dataset.steps.length })}
          </span>
          <span className={styles.viewingHint}>{t("modules.dataCleaning.readOnly")}</span>
          <button
            type="button"
            className={buttons.button}
            disabled={blocked}
            onClick={() => viewed !== null && openBranch(dataset.id, viewed)}
          >
            {t("modules.dataCleaning.branchHere")}
          </button>
          <button type="button" className={buttons.button} onClick={backToEnd}>
            {t("modules.dataCleaning.backToEnd")}
          </button>
        </div>
      )}
      {issue && <IssueBanner dataset={dataset} issue={issue} />}
      {historyError && (
        <p role="alert" className={styles.problem}>
          {errorText(t, historyError)}
        </p>
      )}
      <div id={CLEANING_PANEL_ID} role="tabpanel" aria-labelledby={cleaningTabId(tab)} className={profileStyles.panel}>
        {preview.isFetching && !ready && (
          <p role="status" className={styles.state}>
            <LoaderCircle size={14} aria-hidden="true" /> {t("modules.dataCleaning.loadingData")}
          </p>
        )}
        {preview.isError && (
          <div role="alert" className={styles.problem}>
            <p className={styles.problemTitle}>{t("modules.dataCleaning.loadError")}</p>
            <p>{errorText(t, preview.error)}</p>
            {preview.error instanceof ApiError && preview.error.path && (
              <p className={styles.problemPath}>{preview.error.path}</p>
            )}
            {preview.error instanceof ApiError && preview.error.code === "source_missing" && <ChangeSource dataset={dataset} />}
          </div>
        )}
        {ready && tab === "data" && (
          <DataTable
            key={dataset.id}
            preview={preview.data}
            revision={preview.dataUpdatedAt}
            editable={!viewing && issue === null && (sample?.editable ?? true)}
            onAction={blocked ? undefined : openAction}
          />
        )}
        {ready && tab === "profile" && <ProfileView preview={preview.data} revision={preview.dataUpdatedAt} sample={sample} />}
        {ready && tab === "schema" && <SchemaView preview={preview.data} revision={preview.dataUpdatedAt} sample={sample} />}
      </div>

      {editing && editing.datasetId === dataset.id && (
        <EditStepDialog dataset={dataset} stepId={editing.stepId} onClose={closeEditor} />
      )}
      {describing && describing.datasetId === dataset.id && described && (
        <CommentDialog dataset={dataset} step={described} onClose={closeComment} />
      )}
      {operation && ready && !blocked && (
        <OperationDialog
          operation={operation.operation}
          initial={operation.initial}
          own={operation.own}
          engine={preview.data.engine}
          dataset={dataset}
          columns={preview.data.columns}
          at={viewed}
          stepTitle={stepTitle}
          onClose={() => setOperation(null)}
        />
      )}
      {branching && branching.datasetId === dataset.id && (
        <BranchDialog dataset={dataset} at={branching.at} onClose={closeBranch} />
      )}
    </div>
  );
}
