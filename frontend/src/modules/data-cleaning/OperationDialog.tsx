import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useApplyStep, useStepChange } from "../../api/datasets";
import type { ColumnInfo, DatasetEntry, Operation, Step, StepTarget } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { buildKwargs, initialValues, valuesFromKwargs, type FieldValue, type FormValues } from "./operations/form";
import styles from "./operations/OperationForm.module.css";
import { ParamField } from "./operations/ParamField";
import { StepPreview } from "./operations/StepPreview";

interface OperationDialogProps {
  operation: Operation;
  dataset: DatasetEntry;
  /** Columns of the state the step runs on (the current state, or the state before the edited step). */
  columns: ColumnInfo[];
  onClose: () => void;
  /** Editing a recorded step: its form starts with the step's parameters and "Save" replaces them. */
  edit?: { step: Step; index: number };
}

/**
 * Form of any Core operation, built from its parameter schema, with a preview of its effect on the first
 * rows. "Apply step" runs it in Core on the whole dataset; editing a step, "Save changes" gives it the new
 * parameters and runs the following steps again. Cancel or Esc leave the dataset unchanged.
 */
export function OperationDialog({ operation, dataset, columns, onClose, edit }: OperationDialogProps) {
  const { t } = useTranslation();
  const step = useApplyStep();
  const stepChange = useStepChange();
  const mutation = edit ? stepChange : step;
  const names = useMemo(() => columns.map((column) => column.name), [columns]);
  const [values, setValues] = useState<FormValues>(() =>
    edit ? valuesFromKwargs(operation, edit.step.kwargs ?? {}, names) : initialValues(operation, names),
  );
  const [attempts, setAttempts] = useState(0);
  const paramsRef = useRef<HTMLDivElement>(null);
  const { kwargs, errors } = useMemo(() => buildKwargs(operation, values), [operation, values]);
  const target = useMemo<StepTarget>(() => (edit ? { mode: "edit", at: edit.index } : { mode: "append" }), [edit]);

  // After a rejected submit, move focus to the first field to fix
  useEffect(() => {
    if (attempts) paramsRef.current?.querySelector<HTMLElement>("[data-invalid] :is(input, select, textarea)")?.focus();
  }, [attempts]);

  const submit = async () => {
    if (!kwargs) {
      setAttempts((count) => count + 1);
      return;
    }
    try {
      if (edit) {
        await stepChange.change({
          kind: "edit", datasetId: dataset.id, stepId: edit.step.id, function: operation.name, kwargs,
        });
      } else {
        await step.apply({ datasetId: dataset.id, function: operation.name, kwargs });
      }
      onClose();
    } catch {
      // shown below from the mutation's error
    }
  };

  const set = (name: string) => (value: FieldValue) => setValues((current) => ({ ...current, [name]: value }));
  const example = operation.example;
  const submitLabel = edit
    ? mutation.isPending ? t("operations.saving") : t("operations.save")
    : mutation.isPending ? t("operations.applying") : t("operations.apply");

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={edit ? t("operations.editTitle", { n: edit.index + 1, title: operation.title }) : operation.title}
      description={edit ? t("operations.editDescription") : operation.description}
      width={880}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={buttons.primary} disabled={mutation.isPending} onClick={() => void submit()}>
            {submitLabel}
          </button>
        </>
      }
    >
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
                param={param}
                value={values[param.name]}
                onChange={set(param.name)}
                columns={names}
                error={error && (attempts > 0 || error.code !== "required") ? error : undefined}
                example={example?.[param.name]}
              />
            );
          })}
          {/* Enter in a text field submits */}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </div>
        <aside className={styles.side} aria-label={t("operations.form.aboutLabel")}>
          <StepPreview dataset={dataset} operation={operation.name} kwargs={kwargs} target={target} />
          <p>{t(edit ? "operations.form.fullDataEdit" : "operations.form.fullData")}</p>
          {example && (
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
