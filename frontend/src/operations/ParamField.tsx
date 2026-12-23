import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import type { OperationParam } from "../api/types";
import buttons from "../ui/buttons.module.css";
import forms from "../ui/forms.module.css";
import { asText, type FieldError, type FieldValue, type MappingRow } from "./form";
import styles from "./OperationForm.module.css";

interface FieldProps {
  param: OperationParam;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  columns: string[];
  error?: FieldError;
  /** Example value from the Core registry, shown as a placeholder. */
  example?: unknown;
  /** Other datasets of the project and snapshots, for ``dataset`` / ``datasets`` parameters. */
  inputs?: InputChoice[];
  /** Where there is little room (a node of a workflow): the help is the label's tooltip. */
  compact?: boolean;
}

/** A dataset a join / concat step can use: another dataset of the project (its current state is frozen
 * in a snapshot when the step is applied) or an existing snapshot. */
export interface InputChoice {
  /** Dataset id or snapshot alias: the value sent to the backend. */
  value: string;
  label: string;
  group: "dataset" | "snapshot";
  /** Shown after the label (shape, "outdated"...). */
  note?: string;
}

function InputsPicker({ id, value, onChange, inputs, describedBy }: {
  id: string;
  value: string[];
  onChange: (value: string[]) => void;
  inputs: InputChoice[];
  describedBy: string;
}) {
  const { t } = useTranslation();
  const labels = new Map(inputs.map((input) => [input.value, input.label]));
  const toggle = (item: string, checked: boolean) =>
    onChange(checked ? [...value.filter((other) => other !== item), item] : value.filter((other) => other !== item));
  return (
    <div className={styles.columns}>
      <div className={styles.checkList} role="group" aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
        {inputs.length === 0 && <p className={forms.hint}>{t("operations.form.noInputs")}</p>}
        {inputs.map((input) => (
          <label key={input.value} className={styles.check}>
            <input type="checkbox" checked={value.includes(input.value)} onChange={(event) => toggle(input.value, event.target.checked)} />
            <span>
              {input.label}
              <span className={styles.optional}> · {input.note ?? t(`operations.form.input_${input.group}`)}</span>
            </span>
          </label>
        ))}
      </div>
      {value.length > 1 && (
        <p className={forms.hint}>
          {t("operations.form.selectedOrder", { columns: value.map((item) => labels.get(item) ?? item).join(", ") })}
        </p>
      )}
    </div>
  );
}

const FILTER_FROM = 10; // show a filter box in column lists longer than this

function ColumnsPicker({ id, value, onChange, columns, describedBy }: {
  id: string;
  value: string[];
  onChange: (value: string[]) => void;
  columns: string[];
  describedBy: string;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("");
  const shown = filter ? columns.filter((name) => name.toLowerCase().includes(filter.toLowerCase())) : columns;
  const toggle = (name: string, checked: boolean) =>
    onChange(checked ? [...value.filter((item) => item !== name), name] : value.filter((item) => item !== name));
  return (
    <div className={styles.columns}>
      <div className={forms.row}>
        {columns.length > FILTER_FROM && (
          <input
            className={`${forms.input} ${forms.grow}`}
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("operations.form.filterColumns")}
            aria-label={t("operations.form.filterColumns")}
          />
        )}
        <button type="button" className={styles.textButton} onClick={() => onChange([...value, ...shown.filter((name) => !value.includes(name))])}>
          {t("operations.form.all")}
        </button>
        <button type="button" className={styles.textButton} onClick={() => onChange(value.filter((name) => !shown.includes(name)))}>
          {t("operations.form.none")}
        </button>
      </div>
      <div className={styles.checkList} role="group" aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
        {shown.map((name) => (
          <label key={name} className={styles.check}>
            <input type="checkbox" checked={value.includes(name)} onChange={(event) => toggle(name, event.target.checked)} />
            <span className={styles.columnName}>{name}</span>
          </label>
        ))}
      </div>
      {value.length > 1 && (
        <p className={forms.hint}>{t("operations.form.selectedOrder", { columns: value.join(", ") })}</p>
      )}
    </div>
  );
}

function MappingEditor({ id, value, onChange, columns, example, describedBy }: {
  id: string;
  value: MappingRow[];
  onChange: (value: MappingRow[]) => void;
  columns: string[];
  example?: unknown;
  describedBy: string;
}) {
  const { t } = useTranslation();
  const rows: MappingRow[] = value.length ? value : [["", ""]];
  const sample =
    example && typeof example === "object" && !Array.isArray(example)
      ? Object.entries(example as Record<string, unknown>)[0]
      : undefined;
  const update = (index: number, row: MappingRow) => onChange(rows.map((item, i) => (i === index ? row : item)));
  return (
    <div role="group" aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
      <datalist id={`${id}-columns`}>
        {columns.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {rows.map(([key, item], index) => (
        <div key={index} className={styles.pair}>
          <input
            className={forms.input}
            list={`${id}-columns`}
            value={key}
            placeholder={sample ? t("operations.form.eg", { value: sample[0] }) : undefined}
            aria-label={t("operations.form.key", { n: index + 1 })}
            onChange={(event) => update(index, [event.target.value, item])}
          />
          <span aria-hidden="true">→</span>
          <input
            className={forms.input}
            value={item}
            placeholder={sample ? t("operations.form.eg", { value: asText(sample[1]) }) : undefined}
            aria-label={t("operations.form.value", { n: index + 1 })}
            onChange={(event) => update(index, [key, event.target.value])}
          />
          <button
            type="button"
            className={buttons.icon}
            aria-label={t("operations.form.removeRow", { n: index + 1 })}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      <button type="button" className={styles.textButton} onClick={() => onChange([...rows, ["", ""]])}>
        <Plus size={14} aria-hidden="true" /> {t("operations.form.addPair")}
      </button>
    </div>
  );
}

function ListEditor({ id, value, onChange, example, describedBy }: {
  id: string;
  value: string[];
  onChange: (value: string[]) => void;
  example?: unknown;
  describedBy: string;
}) {
  const { t } = useTranslation();
  const items = value.length ? value : [""];
  const samples = Array.isArray(example) ? example.map(asText) : [];
  const move = (index: number, to: number) => {
    const next = [...items];
    [next[index], next[to]] = [next[to], next[index]];
    onChange(next);
  };
  return (
    <div role="group" aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
      {items.map((item, index) => (
        <div key={index} className={styles.listItem}>
          <input
            className={forms.input}
            value={item}
            placeholder={samples[index] === undefined ? undefined : t("operations.form.eg", { value: samples[index] })}
            aria-label={t("operations.form.item", { n: index + 1 })}
            onChange={(event) => onChange(items.map((current, i) => (i === index ? event.target.value : current)))}
          />
          <button type="button" className={buttons.icon} disabled={index === 0} aria-label={t("operations.form.moveUp", { n: index + 1 })} onClick={() => move(index, index - 1)}>
            <ArrowUp size={14} aria-hidden="true" />
          </button>
          <button type="button" className={buttons.icon} disabled={index === items.length - 1} aria-label={t("operations.form.moveDown", { n: index + 1 })} onClick={() => move(index, index + 1)}>
            <ArrowDown size={14} aria-hidden="true" />
          </button>
          <button type="button" className={buttons.icon} aria-label={t("operations.form.removeItem", { n: index + 1 })} onClick={() => onChange(items.filter((_, i) => i !== index))}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      <button type="button" className={styles.textButton} onClick={() => onChange([...items, ""])}>
        <Plus size={14} aria-hidden="true" /> {t("operations.form.addItem")}
      </button>
    </div>
  );
}

/** One parameter of a Core operation, rendered by its ``kind``. */
export function ParamField({ param, value, onChange, columns, error, example, inputs = [], compact }: FieldProps) {
  const { t } = useTranslation();
  const id = `param-${useId().replace(/:/g, "")}-${param.name}`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const kindHint =
    param.kind === "any" || param.kind === "list"
      ? t("operations.form.jsonOrText")
      : param.kind === "condition"
        ? t("operations.form.condition")
        : "";
  const hint = compact ? "" : [param.help, kindHint].filter(Boolean).join(" · ");
  const describedBy = [hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ");
  const common = {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy || undefined,
  };
  // the fields of a macro have the name and the first value its author gave them
  const usual = param.ui.label && !param.required && !["", "[]", "{}"].includes(asText(param.default));
  const placeholder = usual
    ? t("operations.form.ifEmpty", { value: asText(param.default) })
    : example === undefined ? undefined : t("operations.form.eg", { value: asText(example) });
  const label = param.ui.label
    ? <span className={styles.givenName}>{String(param.ui.label)}</span>
    : <span className={styles.paramName} title={compact ? param.help : undefined}>{param.name}</span>;

  let control;
  switch (param.kind) {
    case "bool":
      control = (
        <label className={styles.check}>
          <input type="checkbox" {...common} checked={value as boolean} onChange={(event) => onChange(event.target.checked)} />
          {label}
        </label>
      );
      break;
    case "column":
      control = (
        <select {...common} className={forms.input} value={value as string} onChange={(event) => onChange(event.target.value)}>
          <option value="">{param.required ? t("operations.form.chooseColumn") : t("operations.form.noValue")}</option>
          {columns.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      );
      break;
    case "dataset": {
      const groups = (["dataset", "snapshot"] as const)
        .map((group) => ({ group, items: inputs.filter((input) => input.group === group) }))
        .filter(({ items }) => items.length > 0);
      const known = inputs.some((input) => input.value === value);
      control = (
        <select {...common} className={forms.input} value={value as string} onChange={(event) => onChange(event.target.value)}>
          <option value="">{inputs.length ? t("operations.form.chooseInput") : t("operations.form.noInputs")}</option>
          {!known && value !== "" && <option value={value as string}>{value as string}</option>}
          {groups.map(({ group, items }) => (
            <optgroup key={group} label={t(`operations.form.inputs_${group}`)}>
              {items.map((input) => (
                <option key={input.value} value={input.value}>
                  {input.note ? `${input.label} · ${input.note}` : input.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      );
      break;
    }
    case "datasets":
      control = <InputsPicker id={id} value={value as string[]} onChange={onChange} inputs={inputs} describedBy={describedBy} />;
      break;
    case "choice":
      control = (
        <select {...common} className={forms.input} value={value as string} onChange={(event) => onChange(event.target.value)}>
          {(param.required || param.default === null) && (
            <option value="">{param.required ? t("operations.form.choose") : t("operations.form.noValue")}</option>
          )}
          {param.choices.map((choice) => (
            <option key={String(choice)} value={String(choice)}>
              {String(choice)}
            </option>
          ))}
        </select>
      );
      break;
    case "int":
    case "float":
      control = (
        <input
          {...common}
          className={forms.input}
          type="number"
          inputMode={param.kind === "int" ? "numeric" : "decimal"}
          step={param.kind === "int" ? 1 : "any"}
          min={param.min ?? undefined}
          max={param.max ?? undefined}
          value={value as string}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      );
      break;
    case "columns":
      control = (
        <ColumnsPicker id={id} value={value as string[]} onChange={onChange} columns={columns} describedBy={describedBy} />
      );
      break;
    case "mapping":
      control = (
        <MappingEditor id={id} value={value as MappingRow[]} onChange={onChange} columns={columns} example={example} describedBy={describedBy} />
      );
      break;
    case "list":
      control = <ListEditor id={id} value={value as string[]} onChange={onChange} example={example} describedBy={describedBy} />;
      break;
    case "condition":
    case "expression":
      control = (
        <textarea
          {...common}
          className={`${forms.input} ${styles.textarea}`}
          rows={2}
          value={value as string}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      );
      break;
    default: // column names, text and free values
      control = (
        <input
          {...common}
          className={forms.input}
          value={value as string}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }

  const grouped = ["columns", "mapping", "list", "datasets"].includes(param.kind);
  return (
    <div className={`${forms.field} ${styles.field}`} data-invalid={error ? "" : undefined}>
      {param.kind !== "bool" &&
        (grouped ? (
          <span id={`${id}-label`} className={forms.label}>
            {label}
            {!param.required && !compact && <span className={styles.optional}> · {t("operations.form.optional")}</span>}
          </span>
        ) : (
          <label id={`${id}-label`} htmlFor={id} className={forms.label}>
            {label}
            {!param.required && !compact && <span className={styles.optional}> · {t("operations.form.optional")}</span>}
          </label>
        ))}
      {control}
      {hint && (
        <p id={hintId} className={forms.hint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={styles.error}>
          {t(`operations.errors.${error.code}`, "limit" in error ? { limit: error.limit } : {})}
        </p>
      )}
    </div>
  );
}
