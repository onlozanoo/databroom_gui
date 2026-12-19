import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { AlertTriangle, ChevronDown, FileUp, History, LoaderCircle, PanelRightOpen, Redo2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import { useActiveDataset, useDatasetIssue, useDatasetPreview, useRedo, useUndo } from "../../api/datasets";
import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./DataCleaningModule.module.css";
import { DataTable, type TableAction } from "./DataTable";
import { BranchDialog } from "./BranchDialog";
import { CodePanel, CodeTab } from "./code/CodeViews";
import { useCodeView, type CleaningTab } from "./code/store";
import { useBranchDialog, useHistoryView, useStepEditor, useViewedStep } from "./history";
import type { DatasetEntry, Operation, Step } from "../../api/types";
import { OperationDialog } from "./OperationDialog";
import { menuGroups, type MenuId } from "./operations/menus";

const MENUS: MenuId[] = ["clean", "transform", "combine"];
// Profile and Schema join these in a later block of v0.4.0 (DESIGN_GUIDE section 6)
const TABS: CleaningTab[] = ["data", "code"];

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
  useEffect(() => {
    if (!step) onClose(); // removed or undone meanwhile
  }, [step, onClose]);
  if (!step || !operation) return null;
  if (before.isError) {
    return (
      <p role="alert" className={styles.problem}>
        {errorText(t, before.error)}
      </p>
    );
  }
  if (!before.isSuccess || (before.data.at ?? null) !== index) return null;
  return (
    <OperationDialog
      operation={operation}
      dataset={dataset}
      columns={before.data.columns}
      edit={{ step, index }}
      onClose={onClose}
    />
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
  const [operation, setOperation] = useState<{ operation: Operation; initial?: Record<string, unknown> } | null>(null);
  const editing = useStepEditor((state) => state.editing);
  const closeEditor = useStepEditor((state) => state.close);
  const issue = useDatasetIssue(dataset);
  const branching = useBranchDialog((state) => state.branching);
  const openBranch = useBranchDialog((state) => state.open);
  const closeBranch = useBranchDialog((state) => state.close);
  const tab = useCodeView((state) => state.tab);
  const setTab = useCodeView((state) => state.setTab);
  const panelOpen = useCodeView((state) => state.panelOpen);
  const setPanelOpen = useCodeView((state) => state.setPanelOpen);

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
  const stepTitle = (step: Step) => operations.data?.find((item) => item.name === step.function)?.title ?? step.function;
  const failingTitle = issue
    ? (operations.data?.find((item) => item.name === issue.function)?.title ?? issue.function)
    : "";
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
                <DropdownMenu.Item className={styles.menuItem} onSelect={() => setTab("code")}>
                  {t("modules.dataCleaning.exportCode")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      <div className={styles.tabBar}>
        <div className={styles.tabs} role="tablist" aria-label={t("modules.dataCleaning.views")}>
          {TABS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              id={`cleaning-tab-${item}`}
              aria-selected={tab === item}
              aria-controls="cleaning-tabpanel"
              tabIndex={tab === item ? 0 : -1}
              className={styles.tab}
              onClick={() => setTab(item)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                const step = event.key === "ArrowRight" ? 1 : TABS.length - 1;
                const next = TABS[(TABS.indexOf(item) + step) % TABS.length];
                setTab(next);
                document.getElementById(`cleaning-tab-${next}`)?.focus();
              }}
            >
              {t(`modules.dataCleaning.tab_${item}`)}
            </button>
          ))}
        </div>
        {tab === "data" && !panelOpen && (
          <button type="button" className={styles.panelToggle} onClick={() => setPanelOpen(true)}>
            <PanelRightOpen size={14} aria-hidden="true" />
            {t("code.showPanel")}
          </button>
        )}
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
      {issue && (
        <div className={styles.issueBanner} role="alert">
          <p className={styles.issueBannerTitle}>
            <AlertTriangle size={16} aria-hidden="true" />
            {t("steps.issueTitle", { n: issue.index + 1, title: failingTitle })}
          </p>
          <p className={styles.issueBannerBody}>
            <span className={styles.issueBannerMessage}>{issue.message}</span>
          </p>
          <p className={styles.issueBannerBody}>{t("steps.issueHint", { n: issue.index })}</p>
        </div>
      )}
      {historyError && (
        <p role="alert" className={styles.problem}>
          {errorText(t, historyError)}
        </p>
      )}
      <div
        id="cleaning-tabpanel"
        role="tabpanel"
        aria-labelledby={`cleaning-tab-${tab}`}
        className={styles.tabPanel}
      >
        {tab === "code" ? (
          <CodeTab dataset={dataset} viewed={viewed} />
        ) : (
          <div className={styles.workArea}>
            <div className={styles.tableArea}>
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
                </div>
              )}
              {ready && (
                <DataTable
                  key={dataset.id}
                  preview={preview.data}
                  revision={preview.dataUpdatedAt}
                  editable={!viewing && issue === null}
                  onAction={blocked ? undefined : openAction}
                />
              )}
            </div>
            {panelOpen && <CodePanel dataset={dataset} viewed={viewed} />}
          </div>
        )}
      </div>

      {editing && editing.datasetId === dataset.id && (
        <EditStepDialog dataset={dataset} stepId={editing.stepId} onClose={closeEditor} />
      )}
      {operation && ready && !blocked && (
        <OperationDialog
          operation={operation.operation}
          initial={operation.initial}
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
