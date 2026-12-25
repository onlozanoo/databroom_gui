/** The settings of a loop, of what is only inside one (its data, a collection, how an output is put together) and of what
 *  shows something. */
import { Layers, Plus, Rows3, SquareArrowOutDownRight, Tags, X, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { PARAMETER_TYPES, type ParameterType } from "../../api/parameters";
import type { WorkflowCatalog, WorkflowNode } from "../../api/workflows";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { TextField } from "../../ui/TextField";
import type { NodeValues } from "./Bindings";
import { CheckedText, NeededValues, Outputs } from "./DecisionSettings";
import { COLLECTED, readValues, type Reconfigure } from "./decisions";
import decision from "./DecisionSettings.module.css";
import {
  collectedAs, FOR_EACH, FORMS, givingOf, INPUT, isVariable, LOOPS_OVER, loopTables, OUT, overOf, overTables, ROUND, SHOW, shownRows, SUMMARY,
  TABLE, tableOf, tablesOf, variableFrom, variableOf, withRoundNamed, withTableName, withTables, withVariable,
  type Form, type Over, type OverKind,
} from "./loops";
import styles from "./Loops.module.css";
import { insideText } from "./nodeText";
import panel from "./PipelineBuilder.module.css";
import { columnType } from "./ValueSettings";

const OVER_ICONS: Record<OverKind, LucideIcon> = { groups: Rows3, values: Tags, tables: Layers };
export const DEFAULT_ROUNDS = 100;
const MOST_ROUNDS = 10_000;
const MOST_ROWS = 50;

/** ``config`` with ``key``, or without it when there is no value. */
const having = (config: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> => {
  const { [key]: _, ...rest } = config;
  return value === undefined ? rest : { ...rest, [key]: value };
};

/** Keep a change, or say why not; ``key``: of the fields that go back then to what is kept. */
function useKeep({ settings, onRefused }: NodeValues) {
  const [key, setKey] = useState(0);
  const refuse = (message: string) => {
    onRefused(message);
    setKey((count) => count + 1);
  };
  const keep = (change: Reconfigure) => void settings(change).then((message) => message && refuse(message));
  return { key, keep, refuse };
}

function Choice<T extends string>({ label, value, options, onChange, hint }: {
  label: string;
  value: T | "";
  options: { value: T | ""; text: string }[];
  onChange: (value: T) => void;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className={forms.field}>
      <label className={forms.label} htmlFor={id}>{label}</label>
      <select
        id={id}
        className={forms.input}
        value={value}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => <option key={option.value} value={option.value}>{option.text}</option>)}
      </select>
      {hint && <p id={`${id}-hint`} className={forms.hint}>{hint}</p>}
    </div>
  );
}

/** What a loop goes over, what its rounds get and what it gives. */
export function LoopSettings({ values, catalog, onOpen }: { values: NodeValues; catalog: WorkflowCatalog; onOpen: () => void }) {
  const { t } = useTranslation();
  const { node, document, reaching, describe } = values;
  const { key, keep, refuse } = useKeep(values);
  const name = useId();
  const over = overOf(node);
  const variable = variableOf(node);
  const tables = tablesOf(node);
  const { default_rounds: usual = DEFAULT_ROUNDS, max_rounds: most = MOST_ROUNDS } = catalog.nodes.find((item) => item.kind === FOR_EACH) ?? {};
  const taken = (document.definition.parameters ?? []).map((item) => item.id);
  const columns = reaching.find((input) => input.port === INPUT)?.columns ?? [];
  const names = over.kind === "groups" ? [...new Set([...columns.map((column) => column.name), ...(over.column ? [over.column] : [])])] : [];
  const types = PARAMETER_TYPES.map((type) => ({ value: type, text: t(`parameters.type_${type}`) }));
  const setOver = (next: (over: Over) => Over) => keep((now) => ({ config: { ...now.config, over: next(overOf(now)) } }));

  const goOver = (kind: OverKind) => kind !== over.kind && setOver((now) => (kind === "tables"
    ? overTables(document, node, (giver) => describe(giver).title)
    : { kind, type: now.kind === "tables" ? "string" : now.type, ...(kind === "groups" ? { column: "" } : { values: [] }) } as Over));
  const setColumn = (column: string) => keep((now) => {
    const before = overOf(now);
    if (before.kind !== "groups") return null;
    const found = columns.find((item) => item.name === column);
    const changed = { ...now, config: { ...now.config, over: { ...before, column, type: found ? columnType(found.dtype) : before.type } } };
    // the value is called as its column until it is given another name
    const own = variableOf(now) === variableFrom(before.column, taken);
    return { config: own ? withVariable(changed, variableFrom(column, taken)) : changed.config };
  });
  /** The values of a list as they are written, for ``type`` or for the one it has when its turn comes. */
  const listed = (now: WorkflowNode, text?: string, type?: ParameterType): ReturnType<Reconfigure> => {
    const before = overOf(now);
    if (before.kind !== "values") return null;
    const kind = type ?? before.type;
    const read = readValues(text ?? before.values.map(String).join("\n"), kind);
    if (read.wrong !== null) return t(`flow.wrongValue_${kind}`, { value: read.wrong });
    return { config: { ...now.config, over: { kind: "values", type: kind, values: read.values } } };
  };
  const setType = (type: ParameterType) => keep((now) => {
    const before = overOf(now);
    return before.kind === "groups" ? { config: { ...now.config, over: { ...before, type } } } : listed(now, undefined, type);
  });

  return (
    <>
      <div className={panel.explained}>
        <button type="button" className={buttons.button} onClick={onOpen}>
          <SquareArrowOutDownRight size={14} aria-hidden="true" />
          {t("loops.openInside")}
        </button>
        <p className={forms.hint}>{insideText(t, node)}</p>
      </div>
      <fieldset className={decision.modes}>
        <legend className={forms.label}>{t("loops.over")}</legend>
        {LOOPS_OVER.map((kind) => {
          const Icon = OVER_ICONS[kind];
          return (
            <label key={kind} className={decision.mode} data-chosen={kind === over.kind || undefined}>
              <input type="radio" name={name} checked={kind === over.kind} onChange={() => goOver(kind)} />
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>{t(`loops.over_${kind}`)}</strong>
                <small>{t(`loops.overHelp_${kind}`)}</small>
              </span>
            </label>
          );
        })}
      </fieldset>
      {over.kind === "groups" && (
        <Choice
          label={t("loops.column")}
          value={over.column}
          options={[...(over.column ? [] : [{ value: "", text: t("operations.form.chooseColumn") }]),
            ...names.map((column) => ({ value: column, text: column }))]}
          hint={t(names.length ? "loops.columnHint" : "loops.columnNeeds")}
          onChange={setColumn}
        />
      )}
      {over.kind !== "tables" && (
        <Choice label={t("loops.type")} value={over.type} options={types} onChange={setType} />
      )}
      {over.kind === "values" && (
        <CheckedText
          key={`values ${key}`}
          label={t("loops.values")}
          value={over.values.map(String).join("\n")}
          hint={t("flow.caseValuesHint")}
          against={over.type}
          code={false}
          rows={4}
          onSave={(text) => values.settings((now) => listed(now, text))}
          onRefused={values.onRefused}
        />
      )}
      {over.kind === "tables" && <RoundNames key={`rounds ${key}`} values={values} keep={keep} />}
      <TextField
        key={`variable ${key}`}
        label={t("loops.variable")}
        value={variable}
        tidy={(text) => text.trim()}
        onCommit={(text) => (isVariable(text) ? keep((now) => ({ config: withVariable(now, text) })) : refuse(t("loops.wrongName", { name: text })))}
      />
      <p className={forms.hint}>{t("loops.variableHint", { name: variable || "group" })}</p>
      <div className={panel.explained} role="group" aria-label={t("loops.fixedTables")}>
        <span className={forms.label}>{t("loops.fixedTables")}</span>
        <p className={forms.hint}>{t("loops.fixedTablesHint")}</p>
        {tables.length > 0 && (
          <ul className={styles.names} key={`tables ${key}`}>
            {tables.map((table) => (
              <li key={table}>
                <TextField
                  label={t("loops.tableName", { name: table })}
                  hideLabel
                  value={table}
                  tidy={(text) => text.trim()}
                  onCommit={(text) => (!isVariable(text) ? refuse(t("loops.wrongName", { name: text }))
                    : tables.includes(text) ? refuse(t("loops.repeatedTable", { name: text }))
                    : keep((now) => ({ config: withTableName(now, table, text) })))}
                />
                <button
                  type="button"
                  className={buttons.icon}
                  aria-label={t("loops.removeTable", { name: table })}
                  title={t("loops.removeTable", { name: table })}
                  onClick={() => keep((now) => ({ config: withTables(now, tablesOf(now).filter((item) => item !== table)) }))}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className={buttons.button}
          onClick={() => keep((now) => {
            const had = tablesOf(now);
            let fresh = t("loops.newTable");
            for (let number = 2; had.includes(fresh); number++) fresh = `${t("loops.newTable")}_${number}`;
            return { config: withTables(now, [...had, fresh]) };
          })}
        >
          <Plus size={14} aria-hidden="true" />
          {t("loops.addTable")}
        </button>
      </div>
      <TextField
        key={`most ${key}`}
        label={t("loops.maxRounds")}
        value={String(node.config.max_rounds ?? usual)}
        number={{ min: 1, max: most, step: 1 }}
        onCommit={(text) => {
          const number = text.trim() ? Number(text) : usual;
          if (!Number.isInteger(number) || number < 1 || number > most) return refuse(t("loops.wrongRounds", { most }));
          keep((now) => ({ config: having(now.config, "max_rounds", number === usual ? undefined : number) }));
        }}
      />
      <p className={forms.hint}>{t("loops.maxRoundsHint")}</p>
      <Choice
        label={t("loops.onError")}
        value={node.config.on_round_error === "continue" ? "continue" : "stop"}
        options={(["stop", "continue"] as const).map((item) => ({ value: item, text: t(`loops.onError_${item}`) }))}
        hint={t(`loops.onErrorHint_${node.config.on_round_error === "continue" ? "continue" : "stop"}`)}
        onChange={(chosen) => keep((now) => ({ config: having(now.config, "on_round_error", chosen === "stop" ? undefined : chosen) }))}
      />
      <Outputs values={values} ports={[...givingOf(node).map((inner) => OUT + inner.id), SUMMARY]} />
    </>
  );
}

/** The name of the round of each table: that of its source, or another. */
function RoundNames({ values, keep }: { values: NodeValues; keep: (change: Reconfigure) => void }) {
  const { t } = useTranslation();
  const { node, document, describe } = values;
  const tables = loopTables(document, node);
  const giver = (id: string) => document.definition.nodes.find((item) => item.id === id);
  const titleOf = (id: string) => {
    const found = giver(id);
    return found ? describe(found).title : id;
  };
  // without a name, a source has its own and a step the one it has on screen
  const usual = (id: string) => (giver(id)?.kind === "source" ? "" : titleOf(id));
  return (
    <div className={panel.explained} role="group" aria-label={t("loops.roundNames")}>
      <span className={forms.label}>{t("loops.roundNames")}</span>
      <p className={forms.hint}>{t(tables.length ? "loops.roundNamesHint" : "loops.roundNamesNeeds")}</p>
      {tables.length > 0 && (
        <ul className={styles.tables}>
          {tables.map((table) => (
            <li key={table.edge}>
              <span>{titleOf(table.from.node)}</span>
              <TextField
                label={t("loops.roundNameOf", { name: titleOf(table.from.node) })}
                hideLabel
                value={table.name}
                tidy={(text) => text.trim()}
                onCommit={(text) => keep((now) => ({ config: withRoundNamed(now, table.key, text || usual(table.from.node)) }))}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Which of the data of its loop an input gives: that of the round, or a table that is the same in all of them. */
export function LoopInputSettings({ values, loop }: { values: NodeValues; loop: WorkflowNode }) {
  const { t } = useTranslation();
  const { keep } = useKeep(values);
  const table = tableOf(values.node);
  const names = tablesOf(loop);
  return (
    <Choice
      label={t("loops.gives")}
      value={table === null ? ROUND : TABLE + table}
      options={[
        { value: ROUND, text: t("loops.roundData") },
        ...names.map((name) => ({ value: TABLE + name, text: t("loops.tableNamed", { name }) })),
        ...(table !== null && !names.includes(table) ? [{ value: TABLE + table, text: t("loops.tableGone", { name: table }) }] : []),
      ]}
      hint={t(table === null ? "loops.roundDataHint" : "loops.sameInAll")}
      onChange={(input: string) => keep((now) => ({ config: having(now.config, "input", input === ROUND ? undefined : input) }))}
    />
  );
}

/** What is gathered of each round, and in what. */
export function CollectionSettings({ values }: { values: NodeValues }) {
  const { t } = useTranslation();
  const { node } = values;
  const { keep } = useKeep(values);
  const form = collectedAs(node);
  return (
    <>
      <NeededValues values={values} title={t("loops.collected")} labels={{ [COLLECTED]: t("loops.collected") }} hint={t("loops.collectedHint")} />
      <Choice<Form>
        label={t("loops.gatheredIn")}
        value={form}
        options={FORMS.map((item) => ({ value: item, text: t(`loops.form_${item}`) }))}
        hint={t(`loops.formHint_${form}`)}
        onChange={(as) => keep((now) => ({ config: { ...now.config, as } }))}
      />
      <Choice<ParameterType>
        label={t("loops.collectedType")}
        value={String(node.config.type ?? "") as ParameterType}
        options={PARAMETER_TYPES.map((type) => ({ value: type, text: t(`parameters.type_${type}`) }))}
        onChange={(type) => keep((now) => ({ config: { ...now.config, type } }))}
      />
    </>
  );
}

/** How the tables of the rounds go together in one output of a loop. */
export function ShapeSettings({ values }: { values: NodeValues }) {
  const { t } = useTranslation();
  const { node, reaching } = values;
  const { key, keep } = useKeep(values);
  const shape = node.config.shape === "columns" ? "columns" : "rows";
  const keys = Array.isArray(node.config.keys) ? node.config.keys.map(String) : [];
  const value = typeof node.config.value === "string" ? node.config.value : "";
  const known = reaching.find((input) => input.port === INPUT)?.columns?.map((column) => column.name) ?? [];
  const names = [...new Set([...known, ...keys, ...(value ? [value] : [])])];
  const set = (name: string, given: unknown) => keep((now) => ({ config: having(now.config, name, given) }));
  return (
    <>
      <Choice
        label={t("loops.shape")}
        value={shape}
        options={(["rows", "columns"] as const).map((item) => ({ value: item, text: t(`loops.shape_${item}`) }))}
        hint={t(`loops.shapeHint_${shape}`)}
        onChange={(next) => keep((now) => {
          // what is only of the other one goes
          const { shape: _, round_column: __, align: ___, keys: ____, value: _____, ...rest } = now.config;
          return { config: next === "rows" ? rest : { ...rest, shape: next } };
        })}
      />
      {shape === "rows" ? (
        <>
          <TextField
            key={`round ${key}`}
            label={t("loops.roundColumn")}
            value={String(node.config.round_column ?? "")}
            tidy={(text) => text.trim()}
            onCommit={(text) => set("round_column", text || undefined)}
          />
          <p className={forms.hint}>{t("loops.roundColumnHint")}</p>
          <Choice
            label={t("loops.align")}
            value={node.config.align === "union" ? "union" : "strict"}
            options={(["strict", "union"] as const).map((item) => ({ value: item, text: t(`loops.align_${item}`) }))}
            onChange={(align) => set("align", align === "strict" ? undefined : align)}
          />
        </>
      ) : (
        <>
          <Choice
            label={t("loops.valueColumn")}
            value={value}
            options={[...(value ? [] : [{ value: "", text: t("operations.form.chooseColumn") }]),
              ...names.filter((name) => !keys.includes(name)).map((name) => ({ value: name, text: name }))]}
            hint={t(names.length ? "loops.valueColumnHint" : "loops.columnsNeed")}
            onChange={(name) => set("value", name)}
          />
          {names.some((name) => name !== value) && (
            <fieldset className={decision.choices}>
              <legend className={forms.label}>{t("loops.keys")}</legend>
              {names.filter((name) => name !== value).map((name) => (
                <label key={name} className={panel.check}>
                  <input
                    type="checkbox"
                    checked={keys.includes(name)}
                    onChange={({ target: { checked } }) => keep((now) => {
                      const had = Array.isArray(now.config.keys) ? now.config.keys.map(String) : [];
                      const next = checked ? [...had.filter((item) => item !== name), name] : had.filter((item) => item !== name);
                      return { config: having(now.config, "keys", next.length ? next : undefined) };
                    })}
                  />
                  <span>{name}</span>
                </label>
              ))}
              <p className={forms.hint}>{t("loops.keysHint")}</p>
            </fieldset>
          )}
        </>
      )}
    </>
  );
}

/** What a step shows: a text with values in it, the first rows of its table, or both. */
export function ShowSettings({ values, catalog }: { values: NodeValues; catalog: WorkflowCatalog }) {
  const { t } = useTranslation();
  const { node, settings } = values;
  const { key, keep, refuse } = useKeep(values);
  const most = catalog.nodes.find((item) => item.kind === SHOW)?.max_rows ?? MOST_ROWS;
  return (
    <>
      <CheckedText
        key={`text ${node.id}`}
        label={t("loops.text")}
        value={String(node.config.text ?? "")}
        hint={t("loops.textHint")}
        code={false}
        rows={3}
        onSave={(text) => settings((now) => ({ config: having(now.config, "text", text || undefined) }))}
        onRefused={values.onRefused}
      />
      <NeededValues values={values} title={t("flow.valuesTitle")} hint={t("loops.textValuesHint")} />
      <TextField
        key={`rows ${key}`}
        label={t("loops.rowsShown")}
        value={String(shownRows(node))}
        number={{ min: 0, max: most, step: 1 }}
        onCommit={(text) => {
          const number = Number(text.trim() || 0);
          if (!Number.isInteger(number) || number < 0 || number > most) return refuse(t("loops.wrongShown", { most }));
          keep((now) => ({ config: having(now.config, "rows", number || undefined) }));
        }}
      />
      <p className={forms.hint}>{t("loops.rowsShownHint", { most })}</p>
    </>
  );
}
