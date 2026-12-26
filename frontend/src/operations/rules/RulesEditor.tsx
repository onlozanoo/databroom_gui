/**
 * The rules a table is checked with: a list, a form for each one and, for who prefers it, the same rules as JSON. The
 * two ways edit the same: nothing is kept until it is right.
 */
import { Pencil, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { OperationParam } from "../../api/types";
import type { Severity } from "../../api/workflowRuns";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { HelpLink } from "../../wiki/HelpLink";
import type { FieldValue } from "../form";
import { ParamField } from "../ParamField";
import {
  draftOf, fieldsOf, INCLUSIVE, limitsOf, newDraft, OUTCOMES, outcomeText, readRules, ruleOf, rulesJson, ruleText, ruleTypes,
  SEVERITIES, TABLE, type Edge, type Rule, type RuleDraft, type RuleErrors, type RuleUse,
} from "./rules";
import styles from "./Rules.module.css";

/** The types a column can be asked to have, as Core names them. */
const TYPES = ["numeric", "integer", "float", "text", "boolean", "datetime", "category"];

/** The fields whose faults depend on another one. */
const TOGETHER: Record<string, string[]> = {
  min: ["min", "max"], max: ["min", "max"], columns: ["columns", "other_columns"], limits: SEVERITIES, outcome: SEVERITIES,
};

export interface RulesEditorProps {
  rules: Rule[];
  use: RuleUse;
  /** The types of rule that Core has, when it says them. */
  types?: string[];
  /** The columns of the table, as far as they are known. */
  columns: { name: string; dtype: string }[];
  /** Keep what ``change`` makes of the rules; resolves with why not, or null. */
  onSave: (change: (rules: Rule[]) => Rule[]) => Promise<string | null>;
}

export function RulesEditor({ rules, use, types, columns, onSave }: RulesEditorProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<number | "new" | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const change = (made: (now: Rule[]) => Rule[]) => {
    setRefused(null);
    void onSave(made).then(setRefused);
  };
  const editable = (rule: Rule) => ruleTypes(use, types).includes(rule.type);
  return (
    <div className={styles.rules} role="group" aria-label={t("rules.title")}>
      <span className={forms.label}>{t("rules.title")}</span>
      {rules.length === 0 && <p className={forms.hint}>{t("rules.none")}</p>}
      <ol className={styles.list}>
        {rules.map((rule, index) => {
          const said = ruleText(t, rule);
          const name = rule.name || said;
          const then = outcomeText(t, rule, use);
          return (
            <li key={index} className={styles.rule}>
              <span className={styles.about}>
                <strong>{name}</strong>
                {rule.name && <span className={styles.said}>{said}</span>}
                {then && <span className={forms.hint}>{then}</span>}
              </span>
              <button
                type="button"
                className={buttons.icon}
                aria-label={t("rules.edit", { name })}
                title={editable(rule) ? t("rules.edit", { name }) : t("rules.onlyJson")}
                disabled={!editable(rule)}
                onClick={() => setOpen(index)}
              >
                <Pencil size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={buttons.icon}
                aria-label={t("rules.remove", { name })}
                title={t("rules.remove", { name })}
                onClick={() => change((now) => now.filter((_, at) => at !== index))}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
      <button type="button" className={buttons.button} onClick={() => setOpen("new")}>
        <Plus size={14} aria-hidden="true" />
        {t("rules.add")}
      </button>
      {refused && <p role="alert" className={styles.refused}>{refused}</p>}
      <AsJson rules={rules} onSave={onSave} />
      {open !== null && (
        <RuleDialog
          rule={open === "new" ? undefined : rules[open]}
          use={use}
          types={ruleTypes(use, types)}
          columns={columns}
          onSave={(rule) => onSave((now) => (open === "new" ? [...now, rule] : now.map((item, at) => (at === open ? rule : item))))}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/** The same rules as text. */
function AsJson({ rules, onSave }: Pick<RulesEditorProps, "rules" | "onSave">) {
  const { t } = useTranslation();
  const id = useId();
  const kept = rulesJson(rules);
  const [draft, setDraft] = useState(kept);
  const [wrong, setWrong] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setDraft(kept);
    setWrong(null);
  }, [kept]);
  const apply = async () => {
    const { rules: read, fault } = readRules(draft);
    if (read) return setWrong(await onSave(() => read));
    setWrong(fault ? t("rules.jsonWrong", { line: fault.line, column: fault.column }) : t("rules.jsonNotRules"));
    area.current?.focus();
    if (fault) area.current?.setSelectionRange(fault.at, Math.min(fault.at + 1, draft.length));
  };
  return (
    <details className={styles.advanced}>
      <summary>{t("rules.advanced")}</summary>
      <label className={forms.label} htmlFor={id}>{t("rules.json")}</label>
      <textarea
        ref={area}
        id={id}
        className={`${forms.input} ${styles.json}`}
        rows={10}
        spellCheck={false}
        value={draft}
        aria-invalid={wrong ? true : undefined}
        aria-describedby={wrong ? `${id}-hint ${id}-error` : `${id}-hint`}
        onChange={(event) => setDraft(event.target.value)}
      />
      <p id={`${id}-hint`} className={forms.hint}>{t("rules.jsonHint")}</p>
      {wrong && <p id={`${id}-error`} role="alert" className={styles.refused}>{wrong}</p>}
      <div className={styles.actions}>
        <button type="button" className={buttons.button} disabled={draft === kept} onClick={() => void apply()}>{t("rules.apply")}</button>
        <button
          type="button"
          className={buttons.button}
          disabled={draft === kept}
          onClick={() => {
            setDraft(kept);
            setWrong(null);
          }}
        >
          {t("rules.discard")}
        </button>
      </div>
    </details>
  );
}

/** A field of the forms of operations, for something that is not a parameter of one. */
const asParam = (name: string, kind: OperationParam["kind"], label: string, help = "", required = true): OperationParam => ({
  name, kind, required, default: kind === "columns" ? [] : null, choices: [], nullable: false, help, min: null, max: null,
  must_exist: true, ui: { label },
});

function RuleDialog({ rule, use, types, columns, onSave, onClose }: {
  /** Without it, a new one. */
  rule: Rule | undefined;
  use: RuleUse;
  types: string[];
  columns: RulesEditorProps["columns"];
  onSave: (rule: Rule) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [draft, setDraft] = useState<RuleDraft>(() => (rule ? draftOf(rule, use) : newDraft(types[0], use)));
  const [errors, setErrors] = useState<RuleErrors>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const body = useRef<HTMLFormElement>(null);
  const set = (made: Partial<RuleDraft>) => {
    setDraft((now) => ({ ...now, ...made }));
    // what is being corrected is not wrong any more, until it is saved
    const touched = (Object.keys(made) as (keyof RuleDraft)[])
      .filter((name) => JSON.stringify(made[name]) !== JSON.stringify(draft[name])).flatMap((name) => TOGETHER[name] ?? [name]);
    setErrors((now) => (touched.some((name) => now[name]) ? Object.fromEntries(Object.entries(now).filter(([name]) => !touched.includes(name))) : now));
  };
  const fields = fieldsOf(draft.type);
  const has = (field: string) => fields.includes(field);
  const dtypes = new Map(columns.map((column) => [column.name, column.dtype.toLowerCase()]));
  const isText = (name: string) => {
    const dtype = dtypes.get(name);
    return dtype !== undefined && !/^(u?int|float|decimal|bool|date)/.test(dtype);
  };

  const save = async () => {
    const made = ruleOf(draft, use, rule, isText);
    setErrors(made.errors ?? {});
    setTries((count) => count + 1);
    setRefused(null);
    if (!made.rule) return;
    setSaving(true);
    const message = await onSave(made.rule);
    setSaving(false);
    if (message) setRefused(message);
    else onClose();
  };
  /** How many times it was asked to be kept: only then the focus goes to the first fault. */
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (tries) body.current?.querySelector<HTMLElement>("[data-invalid] :is(input, select, textarea)")?.focus();
  }, [tries]);

  const error = (field: string) => errors[field] && (
    <p id={`${id}-${field}-error`} role="alert" className={styles.refused}>{t(`rules.errors.${errors[field]}`)}</p>
  );
  const invalid = (field: string) => (errors[field] ? { "aria-invalid": true, "aria-describedby": `${id}-${field}-error` } : {});
  /** The names of the columns to choose from, with the ones it has already. */
  const offered = (chosen: string[]) => [...new Set([...columns.map((column) => column.name), ...chosen.filter(Boolean)])];

  type TextKey = "column" | "expr" | "pattern" | "start" | "end" | "a" | "b" | "other" | "tolerance" | "name";
  const field = (name: "columns" | "group_by" | "order_by" | TextKey, kind: OperationParam["kind"], required = true, help = "") => (
    <div key={name} data-invalid={errors[name] ? "" : undefined}>
      <ParamField
        param={asParam(name, kind, t(`rules.field_${name === "expr" && draft.type === TABLE ? "tableExpr" : name}`), help, required)}
        value={draft[name] as FieldValue}
        onChange={(value) => set({ [name]: value })}
        columns={offered(Array.isArray(draft[name]) ? draft[name] : [draft[name]])}
      />
      {error(name)}
    </div>
  );
  const check = (name: "allow_null" | "full" | "strict" | "decreasing" | "relative") => (
    <label key={name} className={styles.check}>
      <input type="checkbox" checked={draft[name]} onChange={(event) => set({ [name]: event.target.checked })} />
      <span>{t(name === "strict" ? `rules.field_strict_${draft.type}` : `rules.field_${name}`)}</span>
    </label>
  );
  const choice = (label: string, value: string, options: readonly string[], words: (option: string) => string, onChange: (value: string) => void, name = "") => (
    <div className={forms.field} data-invalid={errors[name] ? "" : undefined}>
      <label className={forms.label} htmlFor={`${id}-${name}`}>{label}</label>
      <select id={`${id}-${name}`} className={forms.input} value={value} onChange={(event) => onChange(event.target.value)} {...invalid(name)}>
        {!options.includes(value) && <option value={value}>{t("operations.form.choose")}</option>}
        {options.map((option) => <option key={option} value={option}>{words(option)}</option>)}
      </select>
      {error(name)}
    </div>
  );
  const linesOf = (name: "values" | "other_columns", required: boolean) => (
    <div className={forms.field} data-invalid={errors[name] ? "" : undefined}>
      <label className={forms.label} htmlFor={`${id}-${name}`}>{t(`rules.field_${name}`)}</label>
      <textarea
        id={`${id}-${name}`}
        className={`${forms.input} ${styles.lines}`}
        rows={required ? 4 : 2}
        value={draft[name]}
        onChange={(event) => set({ [name]: event.target.value })}
        {...invalid(name)}
      />
      <p className={forms.hint}>{t(`rules.hint_${name}`)}</p>
      {error(name)}
    </div>
  );
  const percentage = (name: string, label: string, value: string, onChange: (value: string) => void) => (
    <div key={name} className={forms.field} data-invalid={errors[name] ? "" : undefined}>
      <label className={forms.label} htmlFor={`${id}-${name}`}>{label}</label>
      <span className={styles.percentage}>
        <input
          id={`${id}-${name}`}
          className={forms.input}
          type="number"
          min={0}
          max={100}
          step="any"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          {...invalid(name)}
        />
        <span aria-hidden="true">%</span>
      </span>
      {error(name)}
    </div>
  );
  const edge = (name: "min" | "max") => {
    const { text, kind } = draft[name];
    const kinds: Edge["kind"][] = kind === "text" ? ["number", "date", "expr", "text"] : ["number", "date", "expr"];
    return (
      <div className={forms.field} data-invalid={errors[name] ? "" : undefined}>
        <label className={forms.label} htmlFor={`${id}-${name}`}>{t(`rules.field_${name}`)}</label>
        <span className={styles.edge}>
          <input
            id={`${id}-${name}`}
            className={forms.input}
            type={kind === "date" ? "date" : "text"}
            inputMode={kind === "number" ? "decimal" : undefined}
            value={text}
            onChange={(event) => set({ [name]: { text: event.target.value, kind } })}
            {...invalid(name)}
          />
          <select
            className={forms.input}
            aria-label={t(`rules.kindOf_${name}`)}
            value={kind}
            onChange={(event) => set({ [name]: { text: "", kind: event.target.value } })}
          >
            {kinds.map((item) => <option key={item} value={item}>{t(`rules.edge_${item}`)}</option>)}
          </select>
        </span>
        {error(name)}
      </div>
    );
  };
  /** A limit is a date when its columns are. */
  const chooseColumns = (names: string[]) => {
    const dates = names.length > 0 && names.every((name) => dtypes.get(name)?.startsWith("date"));
    const suited = ({ text, kind }: Edge): Edge => (text || kind === "expr" ? { text, kind } : { text, kind: dates ? "date" : "number" });
    set({ columns: names, min: suited(draft.min), max: suited(draft.max) });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(rule ? "rules.editTitle" : "rules.addTitle")}
      help={<HelpLink topic="dialog.rule" about={t(rule ? "rules.editTitle" : "rules.addTitle")} apart />}
      width={560}
      footer={(
        <>
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={buttons.primary} disabled={saving} onClick={() => void save()}>{t("common.save")}</button>
        </>
      )}
    >
      <form
        ref={body}
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void save();
        }}
      >
        {choice(t("rules.type"), draft.type, types, (type) => t(`rules.type_${type}`), (type) => {
          setErrors({});
          // what both ask for stays
          set({ type, threshold: "100" });
        }, "type")}
        <p className={forms.hint}>{t(`rules.help_${draft.type}`)}</p>
        {has("columns") && (
          <div data-invalid={errors.columns ? "" : undefined}>
            <ParamField
              param={asParam("columns", "columns", t("rules.field_columns"), t(["unique", "referential"].includes(draft.type) ? "rules.together" : "rules.eachOne"))}
              value={draft.columns}
              onChange={(value) => chooseColumns(value as string[])}
              columns={offered(draft.columns)}
            />
            {!columns.length && <p className={forms.hint}>{t("pipeline.connectForColumns")}</p>}
            {error("columns")}
          </div>
        )}
        {has("column") && field("column", "column")}
        {has("start") && field("start", "column")}
        {has("end") && field("end", "column")}
        {has("a") && field("a", "column")}
        {has("b") && field("b", "column")}
        {has("values") && linesOf("values", true)}
        {has("min") && edge("min")}
        {has("max") && edge("max")}
        {has("inclusive") && choice(t("rules.field_inclusive"), draft.inclusive, INCLUSIVE, (item) => t(`rules.inclusive_${item}`), (inclusive) => set({ inclusive }), "inclusive")}
        {has("pattern") && field("pattern", "str", true, t("rules.hint_pattern"))}
        {has("expected") && choice(t("rules.field_expected"), draft.expected, TYPES, (item) => t(`flow.type_${item}`), (expected) => set({ expected }), "expected")}
        {has("expr") && field("expr", "expression", true, t(draft.type === TABLE ? "rules.hint_tableExpr" : "rules.hint_expr"))}
        {has("other") && field("other", "str", true, t("rules.hint_other"))}
        {has("other_columns") && linesOf("other_columns", false)}
        {has("tolerance") && field("tolerance", "float", false, t("rules.hint_tolerance"))}
        {(["relative", "decreasing", "strict", "full", "allow_null"] as const).filter(has).map(check)}
        {has("order_by") && field("order_by", "columns", false, t("rules.hint_order_by"))}
        {has("group_by") && field("group_by", "columns", false, t("rules.hint_group_by"))}
        <fieldset className={styles.outcome}>
          <legend className={forms.label}>{t("rules.ifNotMet")}</legend>
          {draft.type === TABLE ? choice(t("rules.outcome"), draft.severity, SEVERITIES, (item) => t(`rules.outcome_${item}`), (item) => set({ severity: item as Severity }), "severity")
            : has("threshold") && draft.threshold !== null ? percentage("threshold", t("rules.field_threshold"), draft.threshold, (threshold) => set({ threshold }))
            : use === "validate" ? percentage("allowed", t("rules.field_allowed"), draft.allowed, (allowed) => set({ allowed }))
            : (
              <>
                {choice(t("rules.outcome"), draft.outcome, OUTCOMES, (item) => t(`rules.outcome_${item}`), (item) => set({ outcome: item as RuleDraft["outcome"] }), "outcome")}
                {limitsOf(draft.outcome).map((severity) => percentage(
                  severity, t(`rules.limit_${severity}`), draft.limits[severity],
                  (value) => set({ limits: { ...draft.limits, [severity]: value } }),
                ))}
              </>
            )}
          <p className={forms.hint}>{t(draft.type === TABLE ? "rules.severityHint" : use === "validate" || has("threshold") ? "rules.allowedHint" : "rules.limitsHint")}</p>
        </fieldset>
        {field("name", "str", false, t("rules.hint_name"))}
        {refused && <p role="alert" className={styles.refused}>{refused}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
