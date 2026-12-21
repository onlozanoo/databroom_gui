import type { TFunction } from "i18next";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { AlertTriangle, GripVertical, ListPlus, MoreHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import { MACRO, OWN_FUNCTION, useOwnOperations, useUpdateSteps } from "../../api/custom";
import { useActiveDataset, useDatasetIssue, useStepChange, type StepChange } from "../../api/datasets";
import { useSample } from "../../api/samples";
import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import type { DatasetEntry, Operation, Step, StepIssue } from "../../api/types";
import { errorText, issueText } from "../../i18n/errors";
import panel from "../../shell/SidePanel.module.css";
import styles from "./DataCleaningModule.module.css";
import { useBranchDialog, useStepEditor } from "./history";
import { useHistoryView, useViewedStep } from "../../workspace/historyView";
import { isEditable } from "../../operations/form";
import { stepDetail } from "../../operations/detail";
import { useStepTitle } from "../../operations/titles";
import { useWorkspaceDialogs } from "../../workspace/store";
import workspace from "../../workspace/Workspace.module.css";

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Cells changed by an edit_cells step and their columns: "3 cells · amount, name". */
export function editCellsDetail(t: TFunction, step: Step): string {
  const edits = (step.kwargs?.edits ?? []) as { column?: unknown }[];
  const columns = [...new Set(edits.map((edit) => String(edit.column)))];
  return t("steps.editCells", { count: edits.length, columns: columns.join(", ") });
}

interface StepRowProps {
  dataset: DatasetEntry;
  step: Step;
  index: number;
  title: string;
  operation: Operation | undefined;
  shown: number;
  issue: StepIssue | null;
  /** The dataset works on a sample and this step fails on every row. */
  fullIssue: StepIssue | null;
  busy: boolean;
  onChange: (change: StepChange) => void;
  /** It runs an earlier version of an operation of the project: gives it the current one. */
  onUpdate?: () => void;
}

/** One step of the list: drag handle, the button that shows the state after it, and its actions menu. */
function StepRow({
  dataset, step, index, title, operation, shown, issue, fullIssue, busy, onChange, onUpdate,
}: StepRowProps) {
  const { t } = useTranslation();
  const show = useHistoryView((state) => state.show);
  const edit = useStepEditor((state) => state.edit);
  const openBranch = useBranchDialog((state) => state.open);
  const sortable = useSortable({ id: step.id, disabled: busy });
  const position = index + 1;
  const count = dataset.steps.length;
  const detail = step.function === "edit_cells" ? editCellsDetail(t, step) : stepDetail(step);
  const failing = issue?.index === index;
  const notRun = issue !== null && index > issue.index;
  const failsOnAll = issue === null && fullIssue?.index === index;
  const editable = ([OWN_FUNCTION, MACRO].includes(step.function) || isEditable(step, operation)) && !notRun;
  const base = { datasetId: dataset.id, stepId: step.id };

  const className = [
    styles.step,
    styles.sortableStep,
    !step.enabled && styles.disabled,
    position > shown && !failing && styles.later,
    failing && styles.failing,
    sortable.isDragging && styles.dragging,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      ref={sortable.setNodeRef}
      className={className}
      style={{ transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition }}
      data-step-id={step.id}
    >
      <div className={styles.stepRow}>
        <button
          type="button"
          className={styles.dragHandle}
          aria-label={t("steps.move", { n: position, title })}
          title={t("steps.moveHint")}
          disabled={busy}
          {...sortable.attributes}
          {...sortable.listeners}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={styles.stepButton}
          aria-current={shown === position ? "step" : undefined}
          title={t("modules.dataCleaning.viewStep")}
          // the failing step and the ones after it did not run: their state is the one before the failure
          onClick={() => show(dataset, issue && index >= issue.index ? issue.index : position)}
        >
          <span className={styles.stepName}>
            {failing && <AlertTriangle size={12} className={styles.issueIcon} aria-hidden="true" />}
            {title}
          </span>
          {detail && (
            <span className={styles.stepDetail} title={detail}>
              {detail}
            </span>
          )}
          {!step.enabled && <span className={styles.stepFlag}>{t("steps.disabledFlag")}</span>}
          {notRun && <span className={styles.stepFlag}>{t("steps.notRun")}</span>}
          {onUpdate && <span className={styles.stepFlag}>{t("own.outdatedFlag")}</span>}
        </button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            className={styles.stepMenuTrigger}
            aria-label={t("steps.actions", { n: position, title })}
            title={t("steps.actionsHint")}
            disabled={busy}
          >
            <MoreHorizontal size={14} aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className={styles.menu} align="start" side="right" sideOffset={4}>
              <DropdownMenu.Item
                className={styles.menuItem}
                disabled={!editable}
                title={editable ? undefined : t(notRun ? "steps.editAfterIssue" : "steps.notEditable")}
                onSelect={() => edit(dataset.id, step.id)}
              >
                {t("steps.edit")}
              </DropdownMenu.Item>
              {onUpdate && (
                <DropdownMenu.Item className={styles.menuItem} onSelect={onUpdate}>
                  {t("own.updateStep")}
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item
                className={styles.menuItem}
                onSelect={() => onChange({ kind: "enable", ...base, enabled: !step.enabled })}
              >
                {t(step.enabled ? "steps.disable" : "steps.enable")}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className={styles.menuSeparator} />
              <DropdownMenu.Item
                className={styles.menuItem}
                disabled={index === 0}
                onSelect={() => onChange({ kind: "move", ...base, to: index - 1 })}
              >
                {t("steps.up")}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={styles.menuItem}
                disabled={index === count - 1}
                onSelect={() => onChange({ kind: "move", ...base, to: index + 1 })}
              >
                {t("steps.down")}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className={styles.menuSeparator} />
              <DropdownMenu.Item
                className={styles.menuItem}
                disabled={failing || notRun}
                title={failing || notRun ? t("steps.branchAfterIssue") : undefined}
                onSelect={() => openBranch(dataset.id, position)}
              >
                {t("steps.branch")}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className={styles.menuSeparator} />
              <DropdownMenu.Item className={styles.menuItem} onSelect={() => onChange({ kind: "remove", ...base })}>
                {t("steps.remove")}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      {failing && (
        <p className={styles.issueText}>
          <span className={styles.issueLabel}>{t(issue.code === "untrusted_code" ? "own.waits" : "steps.fails")}</span>{" "}
          {issueText(t, issue)}
        </p>
      )}
      {failsOnAll && (
        <p className={styles.issueText}>
          <AlertTriangle size={12} className={styles.issueIcon} aria-hidden="true" />
          <span className={styles.issueLabel}>{t("steps.failsOnAll")}</span> {issueText(t, fullIssue)}
        </p>
      )}
    </li>
  );
}

/**
 * Steps of the active dataset (contextual section of the side panel), numbered from 0 (the source).
 * Clicking one shows the state after it (operations then start from there); clicking the last one goes back
 * to the end. Each step can be edited, disabled, moved (drag, keyboard or Up / Down), removed or used to start
 * a new dataset; every change to the history can be undone.
 * A step that fails is kept and marked, with the steps after it shown as not run (decision D2).
 */
export function DataCleaningContext() {
  const { t, i18n } = useTranslation();
  const project = useProject();
  const operations = useOperations(i18n.language);
  const byName = useMemo(
    () => new Map((operations.data ?? []).map((operation) => [operation.name, operation])),
    [operations.data],
  );
  const dataset = useActiveDataset();
  const viewed = useViewedStep(dataset);
  const show = useHistoryView((state) => state.show);
  const issue = useDatasetIssue(dataset);
  const fullIssue = useSample(dataset)?.full?.issue ?? null;
  const stepChange = useStepChange();
  const stepTitle = useStepTitle();
  const own = useOwnOperations().data;
  const update = useUpdateSteps();
  const openDialog = useWorkspaceDialogs((state) => state.show);
  // While a move is being sent, the list keeps the order it was dropped in
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const source = dataset?.source ? project.data?.manifest.sources[dataset.source] : undefined;

  if (!dataset) {
    return (
      <section className={panel.section} aria-labelledby="dc-steps">
        <h2 id="dc-steps" className={panel.heading}>
          {t("modules.dataCleaning.steps")}
        </h2>
        <p className={panel.empty}>{t("modules.dataCleaning.noSteps")}</p>
      </section>
    );
  }

  const titleOf = (step: Step | undefined) => (step ? stepTitle(step) : "");
  const stepsById = new Map(dataset.steps.map((step) => [step.id, step]));
  const ordered =
    pendingOrder && pendingOrder.length === dataset.steps.length && pendingOrder.every((id) => stepsById.has(id))
      ? pendingOrder.map((id) => stepsById.get(id)!)
      : dataset.steps;
  const ids = ordered.map((step) => step.id);
  // the state in the table: the one viewed, else the end of the history (the last valid one when a step fails)
  const shown = viewed ?? (issue ? issue.index : dataset.steps.length);
  const busy = stepChange.isPending || update.isPending;

  const run = (change: StepChange) => {
    stepChange.reset();
    update.reset();
    void stepChange.change(change).catch(() => undefined);
  };

  const updateStep = (step: Step, position: number) => {
    stepChange.reset();
    void update
      .update({ name: own!.steps[step.id].name, steps: [{ dataset, step, position }] })
      .catch(() => undefined);
  };
  const failed = update.data?.failed[0];
  const notUpdated = failed ? new ApiError(failed.message, 422, failed.code, null, failed.details) : update.error;

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const to = ids.indexOf(String(over.id));
    const from = ids.indexOf(String(active.id));
    if (to < 0 || from < 0) return;
    const order = [...ids];
    order.splice(to, 0, order.splice(from, 1)[0]);
    setPendingOrder(order);
    stepChange.reset();
    void stepChange
      .change({ kind: "move", datasetId: dataset.id, stepId: String(active.id), to })
      .catch(() => undefined)
      .finally(() => setPendingOrder(null));
  };

  const name = (id: string | number) => titleOf(stepsById.get(String(id)));
  const place = (id: string | number | undefined) => (id === undefined ? 0 : ids.indexOf(String(id)) + 1);
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("steps.dnd.picked", { title: name(active.id), n: place(active.id) }),
    onDragOver: ({ active, over }) =>
      over ? t("steps.dnd.over", { title: name(active.id), n: place(over.id) }) : t("steps.dnd.outside"),
    onDragEnd: ({ active, over }) =>
      over ? t("steps.dnd.dropped", { title: name(active.id), n: place(over.id) }) : t("steps.dnd.cancelled"),
    onDragCancel: () => t("steps.dnd.cancelled"),
  };

  return (
    <section className={panel.section} aria-labelledby="dc-steps">
      <div className={workspace.headingRow}>
        <h2 id="dc-steps" className={panel.heading}>
          {t("modules.dataCleaning.steps")}
        </h2>
        <button
          type="button"
          className={workspace.smallIcon}
          aria-label={t("own.macro.create")}
          title={t(dataset.steps.length ? "own.macro.createHint" : "own.macro.needsSteps")}
          disabled={busy || dataset.steps.length === 0}
          onClick={() => openDialog({ kind: "createMacro", datasetId: dataset.id })}
        >
          <ListPlus size={14} aria-hidden="true" />
        </button>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t("steps.dnd.instructions") } }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol className={styles.steps} aria-labelledby="dc-steps" start={0}>
            <li className={styles.step}>
              <button
                type="button"
                className={styles.stepButton}
                aria-current={shown === 0 ? "step" : undefined}
                title={t("modules.dataCleaning.viewStep")}
                onClick={() => show(dataset, 0)}
              >
                <span className={styles.stepName}>{t("modules.dataCleaning.origin")}</span>
                {source && (
                  <span className={styles.stepDetail} title={source.converted_from ?? source.path}>
                    {fileName(source.path)}
                    {source.converted_from
                      ? ` · ${t("modules.dataCleaning.copiedFrom", { file: fileName(source.converted_from) })}`
                      : source.storage === "copied" && ` · ${t("modules.dataCleaning.copied")}`}
                  </span>
                )}
              </button>
            </li>
            {ordered.map((step, index) => (
              <StepRow
                key={step.id}
                dataset={dataset}
                step={step}
                index={index}
                title={titleOf(step)}
                operation={byName.get(step.function)}
                shown={shown}
                issue={pendingOrder ? null : issue}
                fullIssue={pendingOrder ? null : fullIssue}
                busy={busy}
                onChange={run}
                onUpdate={own?.steps[step.id]?.outdated ? () => updateStep(step, index + 1) : undefined}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      {busy && (
        <p role="status" className={styles.stepsStatus}>
          {t("steps.updating")}
        </p>
      )}
      {stepChange.isError && (
        <p role="alert" className={styles.stepsError}>
          {errorText(t, stepChange.error)}
        </p>
      )}
      {notUpdated && (
        <p role="alert" className={styles.stepsError}>
          {t("own.notUpdated")} {errorText(t, notUpdated)}
        </p>
      )}
    </section>
  );
}
