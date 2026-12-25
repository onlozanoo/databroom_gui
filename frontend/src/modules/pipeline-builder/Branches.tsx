/** The settings of the nodes where branches come together again: ``select`` and ``concat``. */
import { Plus, TriangleAlert, WandSparkles, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { TextField } from "../../ui/TextField";
import styles from "./Branches.module.css";
import type { NodeValues } from "./Bindings";
import {
  COLUMN_TYPES, columnDifferences, expectedOf, proposedColumns, SELECT, type ColumnType, type ExpectedColumn, type Reconfigure,
} from "./decisions";
import panel from "./PipelineBuilder.module.css";

/** ``config`` with ``key``, or without it when there is no value. */
const having = (config: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> => {
  const { [key]: _, ...rest } = config;
  return value === undefined ? rest : { ...rest, [key]: value };
};

export function BranchSettings({ values }: { values: NodeValues }) {
  const { t } = useTranslation();
  const { node, settings, onRefused } = values;
  /** How many changes were refused: their fields go back to what is kept. */
  const [refusals, setRefusals] = useState(0);
  const keep = (change: Reconfigure) => void settings(change).then((message) => {
    if (!message) return;
    onRefused(message);
    setRefusals((count) => count + 1);
  });
  const isSelect = node.kind === SELECT;
  const key = isSelect ? "optional" : "allow_skipped";
  const chosen = node.config[key] === true;
  return (
    <div className={panel.explained}>
      <label className={panel.check}>
        <input
          type="checkbox"
          checked={chosen}
          onChange={({ target: { checked } }) => keep((now) => {
            const config = having(now.config, key, checked || undefined);
            // the columns are for when a branch may not be there
            return { config: isSelect || checked ? config : having(config, "expected_columns", undefined) };
          })}
        />
        <span>{t(`flow.${key}`)}</span>
      </label>
      <p className={forms.hint}>{t(`flow.${key}Hint`)}</p>
      {(isSelect || chosen) && <ExpectedColumns key={refusals} values={values} keep={keep} />}
    </div>
  );
}

/** The columns the result has whichever branch runs. Without them, a warning of those that not every branch has. */
function ExpectedColumns({ values, keep }: { values: NodeValues; keep: (change: Reconfigure) => void }) {
  const { t } = useTranslation();
  const { node, reaching, document, describe } = values;
  const inputs = reaching.filter((input) => input.port === "inputs");
  const expected = expectedOf(node);
  const proposed = proposedColumns(inputs);
  const unknown = inputs.filter((input) => input.columns === null);
  const nameOf = (id: string) => {
    const found = document.definition.nodes.find((item) => item.id === id);
    return found ? describe(found).title : id;
  };
  const set = (columns: ExpectedColumn[] | undefined) =>
    keep((now) => ({ config: having(now.config, "expected_columns", columns) }));
  const change = (next: (columns: ExpectedColumn[]) => ExpectedColumn[]) =>
    keep((now) => ({ config: having(now.config, "expected_columns", next(expectedOf(now) ?? [])) }));
  const differences = expected ? [] : columnDifferences(inputs);
  const lacking = proposed.filter((column) => expected && !expected.some((item) => item.name === column.name));
  const newName = (columns: ExpectedColumn[]) => {
    let number = 1;
    while (columns.some((item) => item.name === t("flow.newColumn", { number }))) number++;
    return t("flow.newColumn", { number });
  };
  return (
    <>
      <label className={`${panel.check} ${styles.fill}`}>
        <input
          type="checkbox"
          checked={expected !== null}
          disabled={expected === null && !proposed.length}
          onChange={(event) => set(event.target.checked ? proposed : undefined)}
        />
        <span>{t("flow.fillColumns")}</span>
      </label>
      <p className={forms.hint}>{t(expected || proposed.length ? "flow.fillColumnsHint" : "flow.fillColumnsNeeds")}</p>
      {expected && (
        <div role="group" aria-label={t("flow.expectedColumns")}>
          <ul className={styles.columns}>
            {expected.map((column) => (
              <li key={column.name}>
                <TextField
                  label={t("flow.columnName", { name: column.name })}
                  hideLabel
                  value={column.name}
                  onCommit={(text) => {
                    const name = text.trim();
                    if (name) change((now) => now.map((item) => (item.name === column.name ? { ...item, name } : item)));
                  }}
                />
                <select
                  className={forms.input}
                  aria-label={t("flow.columnType", { name: column.name })}
                  value={column.type}
                  onChange={(event) => {
                    const type = event.target.value as ColumnType; // the list is back to what is kept when the change is made
                    change((now) => now.map((item) => (item.name === column.name ? { ...item, type } : item)));
                  }}
                >
                  {COLUMN_TYPES.map((type) => <option key={type} value={type}>{t(`flow.type_${type}`)}</option>)}
                </select>
                <button
                  type="button"
                  className={buttons.icon}
                  aria-label={t("flow.removeColumn", { name: column.name })}
                  title={expected.length > 1 ? t("flow.removeColumn", { name: column.name }) : t("flow.lastColumn")}
                  disabled={expected.length < 2}
                  onClick={() => change((now) => now.filter((item) => item.name !== column.name))}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            <button type="button" className={buttons.button} onClick={() => change((now) => [...now, { name: newName(now), type: "text" }])}>
              <Plus size={14} aria-hidden="true" />
              {t("flow.addColumn")}
            </button>
            {lacking.length > 0 && (
              <button
                type="button"
                className={buttons.button}
                title={lacking.map((column) => column.name).join(", ")}
                onClick={() => change((now) => [...now, ...proposed.filter((column) => !now.some((item) => item.name === column.name))])}
              >
                <WandSparkles size={14} aria-hidden="true" />
                {t("flow.addLacking", { count: lacking.length })}
              </button>
            )}
          </div>
        </div>
      )}
      {differences.length > 0 && (
        <div className={styles.differences} role="note" aria-label={t("flow.differencesTitle")}>
          <p className={panel.warning}><TriangleAlert size={14} aria-hidden="true" /> {t("flow.differencesTitle")}</p>
          <ul>
            {differences.map(({ name, missing, types }) => (
              <li key={name}>
                {missing.length > 0 && <div>{t("flow.columnMissing", { name, branches: missing.map(nameOf).join(", ") })}</div>}
                {types.length > 0 && (
                  <div>{t("flow.columnTypes", { name, types: types.map((type) => t(`flow.type_${type}`)).join(", ") })}</div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {unknown.length > 0 && inputs.length > 1 && (
        <p className={forms.hint}>{t("flow.columnsOfUnknown", { names: unknown.map((input) => nameOf(input.node)).join(", ") })}</p>
      )}
    </>
  );
}
