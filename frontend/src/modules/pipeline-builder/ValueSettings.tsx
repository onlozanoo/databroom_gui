/** A step that takes one value out of a table: which one, of which column and of which type. */
import { useTranslation } from "react-i18next";

import type { ParameterType } from "../../api/parameters";
import type { Measure, NodeInputs, WorkflowCatalog, WorkflowNode } from "../../api/workflows";
import forms from "../../ui/forms.module.css";
import { VALUE } from "./graphAdapter";
import styles from "./PipelineBuilder.module.css";

/** What a node of that kind can take out of a table. */
export const measuresOf = (catalog: WorkflowCatalog, kind = VALUE): Measure[] =>
  catalog.nodes.find((item) => item.kind === kind)?.measures ?? [];

/** The type of the values of a column, from the name its engine gives it. */
export function columnType(dtype: string): ParameterType {
  const name = dtype.toLowerCase();
  if (name.startsWith("bool")) return "bool";
  if (/^u?int/.test(name)) return "integer";
  if (/^(float|decimal)/.test(name)) return "float";
  return name.startsWith("date") ? "date" : "string";
}

/** What is taken of the table: which measure, of which column and of which type. */
export interface Measured {
  measure?: string;
  column?: string;
  type?: ParameterType;
}

export function MeasureFields({ value, measures, inputs, onChange }: {
  value: Measured;
  measures: Measure[];
  /** What reaches the node, once known. */
  inputs: NodeInputs["inputs"];
  onChange: (value: Measured) => void;
}) {
  const { t } = useTranslation();
  const measure = measures.find((item) => item.name === value.measure);
  const column = value.column ?? "";
  const columns = inputs.find((input) => input.port === "input")?.columns ?? [];
  const names = [...new Set([...columns.map((item) => item.name), ...(column ? [column] : [])])];
  const { type } = value;
  const types = measure?.types ?? [];
  /** The type a measure of a column gives, when it takes several. */
  const suited = (allowed: ParameterType[], name: string): ParameterType => {
    const found = columns.find((item) => item.name === name);
    const own = found && columnType(found.dtype);
    return own && allowed.includes(own) ? own : type && allowed.includes(type) ? type : allowed[0];
  };
  const { column: _, ...rest } = value;
  return (
    <>
      <label className={forms.field}>
        <span className={forms.label}>{t("pipeline.measure")}</span>
        <select
          className={forms.input}
          value={measure?.name ?? ""}
          onChange={(event) => {
            const next = measures.find((item) => item.name === event.target.value)!;
            onChange({
              ...rest, ...(next.column && column ? { column } : {}), measure: next.name, type: suited(next.types, column),
            });
          }}
        >
          {!measure && <option value="">{t("operations.form.choose")}</option>}
          {measures.map(({ name }) => <option key={name} value={name}>{t(`pipeline.measure_${name}`)}</option>)}
        </select>
      </label>
      {measure?.column !== false && (
        <label className={forms.field}>
          <span className={forms.label}>{t("pipeline.measureColumn")}</span>
          <select
            className={forms.input}
            value={column}
            onChange={(event) => onChange({ ...rest, ...(event.target.value ? { column: event.target.value } : {}), type: suited(types, event.target.value) })}
          >
            <option value="">{t("operations.form.chooseColumn")}</option>
            {names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      )}
      <label className={forms.field}>
        <span className={forms.label}>{t("pipeline.measureType")}</span>
        <select
          className={forms.input}
          value={type ?? ""}
          disabled={types.length < 2}
          onChange={(event) => onChange({ ...value, type: event.target.value as ParameterType })}
        >
          {types.map((item) => <option key={item} value={item}>{t(`parameters.type_${item}`)}</option>)}
        </select>
      </label>
    </>
  );
}

export function ValueSettings({ node, catalog, inputs, onChange }: {
  node: WorkflowNode;
  catalog: WorkflowCatalog;
  /** What reaches it, once known. */
  inputs: NodeInputs["inputs"];
  onChange: (config: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.explained}>
      <MeasureFields
        value={node.config as Measured}
        measures={measuresOf(catalog)}
        inputs={inputs}
        onChange={(value) => onChange({ ...value })}
      />
      <p className={forms.hint}>{t("pipeline.measureHint")}</p>
    </div>
  );
}
