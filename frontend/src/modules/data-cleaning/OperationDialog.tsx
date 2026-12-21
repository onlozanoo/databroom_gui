import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { wasStopped } from "../../api/custom";
import { useApplyStep, useBranchDataset, useDatasetPreview, useStepChange, useStopStepPreview } from "../../api/datasets";
import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import type { ColumnInfo, DatasetEntry, Engine, Operation, OperationParam, Step, StepTarget } from "../../api/types";
import { RunningFunctions } from "../../code/RunningFunctions";
import { limitText } from "../../code/RunParts";
import { useCodeWorkspace } from "../../code/store";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { branchName } from "./BranchDialog";
import { useHistoryView } from "../../workspace/historyView";
import { inputChoices, inputColumns } from "./inputs";
import { buildKwargs, initialValues, valuesFromKwargs, type FieldValue, type FormValues } from "../../operations/form";
import styles from "../../operations/OperationForm.module.css";
import { macroHelp, macroOf, macroSteps, stepCall, stepValues, suggestedValues, type OwnVersion } from "../../operations/own";
import { ParamField } from "../../operations/ParamField";
import { MacroSteps } from "../../operations/MacroSteps";
import { StepPreview } from "./operations/StepPreview";

interface OperationDialogProps {
  operation: Operation;
  dataset: DatasetEntry;
  /** Columns of the state the step runs on (the current state, or the state before the edited step). */
  columns: ColumnInfo[];
  onClose: () => void;
  /** Editing a recorded step: its form starts with the step's parameters and "Save" replaces them. */
  edit?: { step: Step; index: number };
  /** An earlier state is being viewed (the state after ``at`` steps): the step is applied from there. */
  at?: number | null;
  /** Title of each recorded step, to name the steps a replacement removes. */
  stepTitle?: (step: Step) => string;
  /** A new step whose form starts filled with these parameters (from a menu of the table). */
  initial?: Record<string, unknown>;
  /** ``operation`` is this function or macro of the user. */
  own?: OwnVersion;
  /** The kind of table the dataset has (a function of the user may need the other one). */
  engine?: Engine;
  /** Shown over the form. */
  notice?: ReactNode;
}

/** From an earlier state: insert the step there, replace the steps after it, or make a new dataset (D3). */
type FromChoice = "insert" | "replace" | "branch";

/**
 * Form of any Core operation, built from its parameter schema, with a preview of its effect on the first
 * rows. "Apply step" runs it in Core on the whole dataset; editing a step, "Save changes" gives it the new
 * parameters and runs the following steps again. Cancel or Esc leave the dataset unchanged.
 */
export function OperationDialog({
  operation, dataset, columns, onClose, edit, at = null, stepTitle, initial, own, engine, notice,
}: OperationDialogProps) {
  const { t, i18n } = useTranslation();
  const step = useApplyStep();
  const stepChange = useStepChange();
  const branch = useBranchDataset();
  const stopPreview = useStopStepPreview(dataset.id);
  const show = useHistoryView((state) => state.show);
  const backToEnd = useHistoryView((state) => state.backToEnd);
  // from an earlier state (not when editing): where the new step goes
  const from = !edit && at !== null && at < dataset.steps.length ? at : null;
  const [choice, setChoice] = useState<FromChoice>("insert");
  const [confirming, setConfirming] = useState(false);
  const [newName, setNewName] = useState(() => (from === null ? "" : branchName(t, dataset, from + 1)));
  const mutation = edit ? stepChange : choice === "branch" && from !== null ? branch : step;
  const names = useMemo(() => columns.map((column) => column.name), [columns]);
  const macro = macroOf(own);
  const catalog = useOperations(i18n.language).data;
  const helps = useMemo(() => (macro ? macroHelp(macro, catalog ?? []) : {}), [macro, catalog]);
  /** The columns of the table for a field; a recorded step of a macro can also have one that the macro itself makes. */
  const macroColumns = (param: OperationParam) => {
    const recorded = edit && !param.must_exist ? [stepValues(edit.step)[param.name]].flat() : [];
    return [...new Set([...names, ...recorded.filter((name): name is string => typeof name === "string")])];
  };
  const [values, setValues] = useState<FormValues>(() => {
    const given = edit ? stepValues(edit.step) : initial ?? (macro ? suggestedValues(macro, names) : undefined);
    return given ? valuesFromKwargs(operation, given, macro ? macroColumns : names) : initialValues(operation, names);
  });
  const [attempts, setAttempts] = useState(0);
  // join / concat: other datasets and snapshots, and the columns of the chosen one (keys of the other side)
  const project = useProject();
  const inputs = useMemo(() => inputChoices(t, project.data, dataset.id), [t, project.data, dataset.id]);
  const datasetParam = operation.params.find((param) => param.kind === "dataset");
  const chosen = datasetParam && typeof values[datasetParam.name] === "string" ? (values[datasetParam.name] as string) : "";
  const chosenIsDataset = Boolean(project.data?.manifest.datasets.some((item) => item.id === chosen));
  const chosenPreview = useDatasetPreview(chosenIsDataset ? chosen : null);
  const otherColumns = useMemo(
    () => inputColumns(project.data, chosen, chosenPreview.data?.columns.map((column) => column.name)),
    [project.data, chosen, chosenPreview.data],
  );
  const bothSides = useMemo(() => [...names, ...otherColumns.filter((name) => !names.includes(name))], [names, otherColumns]);
  const paramsRef = useRef<HTMLDivElement>(null);
  const { kwargs: fields, errors } = useMemo(
    () => buildKwargs(operation, values, own !== undefined && macro === null), [operation, values, own, macro],
  );
  const call = useMemo(() => stepCall(operation.name, own, fields ?? {}), [operation.name, own, fields]);
  const kwargs = fields ? call.kwargs : null;
  const limit = useCodeWorkspace((state) => state.runTimeout);
  const target = useMemo<StepTarget>(
    () => (edit ? { mode: "edit", at: edit.index } : from !== null ? { mode: "insert", at: from } : { mode: "append" }),
    [edit, from],
  );
  const later = from === null ? 0 : dataset.steps.length - from; // steps after the viewed state

  // After a rejected submit, move focus to the first field to fix
  useEffect(() => {
    if (attempts) paramsRef.current?.querySelector<HTMLElement>("[data-invalid] :is(input, select, textarea)")?.focus();
  }, [attempts]);

  const submit = async () => {
    if (!kwargs) {
      setAttempts((count) => count + 1);
      return;
    }
    if (from !== null && choice === "replace" && !confirming) {
      setConfirming(true);
      return;
    }
    if (from !== null && choice === "branch" && !newName.trim()) return;
    const resumePreview = stopPreview(); // applying would wait for it
    try {
      if (edit) {
        await stepChange.change({
          kind: "edit", datasetId: dataset.id, stepId: edit.step.id, function: call.function, kwargs,
        });
      } else if (from === null) {
        await step.apply({ datasetId: dataset.id, function: call.function, kwargs });
      } else if (choice === "insert") {
        const state = await step.apply({ datasetId: dataset.id, function: call.function, kwargs, index: from });
        const updated = state.manifest.datasets.find((item) => item.id === dataset.id);
        if (updated) show(updated, from + 1); // the state after the new step: go on inserting from there
      } else if (choice === "replace") {
        await step.apply({ datasetId: dataset.id, function: call.function, kwargs, index: from, replace: true });
        backToEnd();
      } else {
        await branch.mutateAsync({
          datasetId: dataset.id, at: from, name: newName.trim(), step: { function: call.function, kwargs },
        });
        backToEnd();
      }
      onClose();
    } catch (error) {
      if (!wasStopped(error)) resumePreview(); // the error is shown below
    }
  };

  const offered = (param: OperationParam) =>
    datasetParam && param.kind === "columns" && !param.must_exist ? bothSides : macro ? macroColumns(param) : names;
  const set = (name: string) => (value: FieldValue) => setValues((current) => ({ ...current, [name]: value }));
  const example = operation.example;
  const pending = mutation.isPending;
  let submitLabel: string;
  if (edit) submitLabel = pending ? t("operations.saving") : t("operations.save");
  else if (from === null) submitLabel = pending ? t("operations.applying") : t("operations.apply");
  else if (choice === "insert") submitLabel = pending ? t("operations.applying") : t("operations.from.submitInsert");
  else if (choice === "replace") {
    submitLabel = pending
      ? t("operations.applying")
      : confirming ? t("operations.from.submitConfirm") : t("operations.from.submitReplace");
  } else submitLabel = pending ? t("operations.from.creating") : t("operations.from.submitBranch");
  const choose = (next: FromChoice) => {
    setChoice(next);
    setConfirming(false);
    step.reset();
    branch.reset();
  };
  const removed = from === null ? [] : dataset.steps.slice(from);

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={edit ? t("operations.editTitle", { n: edit.index + 1, title: operation.title }) : operation.title}
      description={edit ? t("operations.editDescription") : operation.description}
      width={880}
      footer={
        <>
          <span className={styles.footerStatus}>
            <RunningFunctions />
          </span>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={confirming && choice === "replace" ? buttons.danger : buttons.primary}
            disabled={pending || (from !== null && choice === "branch" && !newName.trim())}
            onClick={() => void submit()}
          >
            {submitLabel}
          </button>
        </>
      }
    >
      {notice}
      {from !== null && (
        <fieldset className={styles.from}>
          <legend className={styles.fromLegend}>
            {from === 0 ? t("operations.from.legendSource") : t("operations.from.legend", { k: from })}
          </legend>
          <label className={styles.fromOption}>
            <input type="radio" name="from" checked={choice === "insert"} onChange={() => choose("insert")} />
            <span>
              <span className={styles.fromLabel}>{t("operations.from.insert", { n: from + 1 })}</span>
              <span className={styles.fromHint}>{t("operations.from.insertHint", { count: later })}</span>
            </span>
          </label>
          <label className={styles.fromOption}>
            <input type="radio" name="from" checked={choice === "replace"} onChange={() => choose("replace")} />
            <span>
              <span className={styles.fromLabel}>{t("operations.from.replace", { count: later })}</span>
              <span className={styles.fromHint}>
                {t("operations.from.replaceHint", { count: later, from: from + 1, to: dataset.steps.length })}
              </span>
            </span>
          </label>
          <label className={styles.fromOption}>
            <input type="radio" name="from" checked={choice === "branch"} onChange={() => choose("branch")} />
            <span>
              <span className={styles.fromLabel}>{t("operations.from.branch")}</span>
              <span className={styles.fromHint}>
                {from === 0
                  ? t("operations.from.branchHintSource", { name: dataset.name })
                  : t("operations.from.branchHint", { k: from, name: dataset.name })}
              </span>
            </span>
          </label>
          {choice === "branch" && (
            <label className={`${forms.field} ${styles.fromName}`}>
              <span className={forms.label}>{t("operations.from.branchName")}</span>
              <input
                className={forms.input}
                value={newName}
                maxLength={100}
                onChange={(event) => setNewName(event.target.value)}
              />
            </label>
          )}
          {choice === "replace" && confirming && (
            <p role="alert" className={styles.fromConfirm} ref={(node) => node?.scrollIntoView?.({ block: "nearest" })}>
              {t("operations.from.confirmReplace", {
                count: later,
                from: from + 1,
                to: dataset.steps.length,
                titles: removed.map((item) => (stepTitle ? stepTitle(item) : item.function)).join(", "),
              })}
            </p>
          )}
        </fieldset>
      )}
      <form
        className={styles.layout}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className={styles.params} ref={paramsRef}>
          {operation.params.length === 0 && <p>{t("operations.form.noParams")}</p>}
          {operation.params.map((param) => {
            const error = errors[param.name];
            return (
              <ParamField
                key={param.name}
                param={helps[param.name] ? { ...param, help: helps[param.name] } : param}
                value={values[param.name]}
                onChange={set(param.name)}
                columns={offered(param)}
                error={error && (attempts > 0 || error.code !== "required") ? error : undefined}
                example={example?.[param.name]}
                inputs={inputs}
              />
            );
          })}
          {/* Enter in a text field submits */}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </div>
        <aside className={styles.side} aria-label={t("operations.form.aboutLabel")}>
          <StepPreview
            dataset={dataset}
            operation={call.function}
            kwargs={kwargs}
            target={target}
            showLater={from === null || choice === "insert"}
            applying={pending}
          />
          {own && "engine" in own.definition && engine && own.definition.engine !== engine && (
            <p className={styles.notice}>{t("own.converts", { engine: own.definition.engine, data: engine })}</p>
          )}
          <p>
            {own && !macro
              ? t("own.formInfo", { limit: limitText(t, limit) })
              : t(edit ? "operations.form.fullDataEdit" : "operations.form.fullData")}
          </p>
          {macro && <MacroSteps steps={macroSteps(macro, values)} />}
          {example && !macro && (
            <details className={styles.exampleBox}>
              <summary>{t("operations.form.example")}</summary>
              <pre className={styles.example}>{JSON.stringify(example, null, 2)}</pre>
            </details>
          )}
        </aside>
      </form>
      {mutation.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, mutation.error)}
        </p>
      )}
    </Dialog>
  );
}
