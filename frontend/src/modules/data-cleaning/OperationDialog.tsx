import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useApplyStep } from "../../api/datasets";
import type { ColumnInfo, DatasetEntry } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import styles from "./DataCleaningModule.module.css";

/**
 * Operations offered in v0.1, each a Core registry operation with a hand-made form.
 * Declarative forms for the whole catalog come in v0.2.
 */
export const OPERATIONS = ["remove_empty_rows", "select_columns", "clean_columns", "rename_columns"] as const;
export type OperationId = (typeof OPERATIONS)[number];

export const MENUS: { id: "clean" | "transform"; operations: OperationId[] }[] = [
  { id: "clean", operations: ["remove_empty_rows", "select_columns"] },
  { id: "transform", operations: ["clean_columns", "rename_columns"] },
];

type Kwargs = Record<string, unknown> | null;
interface FormProps {
  columns: ColumnInfo[];
  onChange: (kwargs: Kwargs) => void;
}

/** Column names to snake_case (Core legacy standardize_column_names = these options without accents). */
function CleanColumnsForm({ onChange }: FormProps) {
  const { t } = useTranslation();
  const [accents, setAccents] = useState(false);
  useEffect(() => onChange({ remove_empty: false, snake_case: true, remove_accents: accents }), [accents]);
  return (
    <>
      <p>{t("operations.clean_columns.body")}</p>
      <label className={styles.check}>
        <input type="checkbox" checked={accents} onChange={(event) => setAccents(event.target.checked)} />
        {t("operations.clean_columns.accents")}
      </label>
    </>
  );
}

function RenameColumnsForm({ columns, onChange }: FormProps) {
  const { t } = useTranslation();
  const [column, setColumn] = useState(columns[0]?.name ?? "");
  const [name, setName] = useState("");
  useEffect(() => {
    const clean = name.trim();
    onChange(column && clean && clean !== column ? { mapping: { [column]: clean } } : null);
  }, [column, name]);
  return (
    <>
      <div className={forms.field}>
        <label className={forms.label} htmlFor="op-column">
          {t("operations.rename_columns.column")}
        </label>
        <select id="op-column" className={forms.input} value={column} onChange={(event) => setColumn(event.target.value)}>
          {columns.map((item) => (
            <option key={item.name} value={item.name}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      <div className={forms.field}>
        <label className={forms.label} htmlFor="op-name">
          {t("operations.rename_columns.newName")}
        </label>
        <input id="op-name" className={forms.input} value={name} onChange={(event) => setName(event.target.value)} />
      </div>
    </>
  );
}

function DropColumnsForm({ columns, onChange }: FormProps) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(
    () => onChange(chosen.length > 0 && chosen.length < columns.length ? { columns: chosen, mode: "drop" } : null),
    [chosen],
  );
  const toggle = (name: string, checked: boolean) =>
    setChosen((current) =>
      checked ? columns.map((c) => c.name).filter((n) => n === name || current.includes(n)) : current.filter((n) => n !== name),
    );
  return (
    <fieldset className={styles.fieldset}>
      <legend className={forms.label}>{t("operations.select_columns.columns")}</legend>
      <div className={styles.checkList}>
        {columns.map((column) => (
          <label key={column.name} className={styles.check}>
            <input
              type="checkbox"
              checked={chosen.includes(column.name)}
              onChange={(event) => toggle(column.name, event.target.checked)}
            />
            {column.name}
          </label>
        ))}
      </div>
      {chosen.length > 0 && chosen.length === columns.length && (
        <p className={forms.error}>{t("operations.select_columns.all")}</p>
      )}
    </fieldset>
  );
}

function RemoveEmptyRowsForm({ onChange }: FormProps) {
  const { t } = useTranslation();
  const [percent, setPercent] = useState("90"); // Core default: threshold=0.9
  useEffect(() => {
    const value = Number(percent);
    onChange(percent.trim() !== "" && value >= 0 && value <= 100 ? { threshold: value / 100 } : null);
  }, [percent]);
  return (
    <div className={forms.field}>
      <label className={forms.label} htmlFor="op-threshold">
        {t("operations.remove_empty_rows.threshold")}
      </label>
      <input
        id="op-threshold"
        className={forms.input}
        type="number"
        min={0}
        max={100}
        step={1}
        value={percent}
        onChange={(event) => setPercent(event.target.value)}
      />
      <p className={forms.hint}>{t("operations.remove_empty_rows.hint")}</p>
    </div>
  );
}

const FORMS: Record<OperationId, (props: FormProps) => React.ReactNode> = {
  clean_columns: CleanColumnsForm,
  rename_columns: RenameColumnsForm,
  select_columns: DropColumnsForm,
  remove_empty_rows: RemoveEmptyRowsForm,
};

interface OperationDialogProps {
  operation: OperationId;
  dataset: DatasetEntry;
  columns: ColumnInfo[];
  onClose: () => void;
}

/** Parameters of one operation; "Apply step" runs it in Core. Cancel or Esc leave the dataset unchanged. */
export function OperationDialog({ operation, dataset, columns, onClose }: OperationDialogProps) {
  const { t } = useTranslation();
  const step = useApplyStep();
  const [kwargs, setKwargs] = useState<Kwargs>(null);
  const Form = FORMS[operation];

  const submit = async () => {
    if (!kwargs) return;
    try {
      await step.apply({ datasetId: dataset.id, function: operation, kwargs });
      onClose();
    } catch {
      // shown below from step.error
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(`operations.${operation}.title`)}
      description={t(`operations.${operation}.description`)}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={buttons.primary} disabled={!kwargs || step.isPending} onClick={() => void submit()}>
            {step.isPending ? t("operations.applying") : t("operations.apply")}
          </button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Form columns={columns} onChange={setKwargs} />
        {/* Enter in a text field submits */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
      {step.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, step.error)}
        </p>
      )}
    </Dialog>
  );
}
