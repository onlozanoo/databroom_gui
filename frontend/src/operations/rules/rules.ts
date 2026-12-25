/**
 * The rules a table is checked with (``validate`` and the ``assert`` nodes) between what Core keeps and the fields of
 * their form. Pure functions; Core checks whatever is sent.
 */
import type { TFunction } from "i18next";

import type { Severity } from "../../api/workflowRuns";
import { jsonOrText } from "../form";

/** A rule as Core keeps it. */
export interface Rule {
  type: string;
  name?: string;
  [key: string]: unknown;
}

/** Whose rules they are: an ``assert`` gives each one its limits, and has rules about the whole table. */
export type RuleUse = "assert" | "validate";

export const TABLE = "table";

/** What the form asks for in each type of rule. */
const FIELDS: Record<string, readonly string[]> = {
  not_null: ["columns"],
  completeness: ["columns", "threshold"],
  unique: ["columns"],
  in_set: ["columns", "values", "allow_null"],
  range: ["columns", "min", "max", "inclusive", "allow_null"],
  regex: ["columns", "pattern", "full", "allow_null"],
  dtype: ["columns", "expected"],
  rule: ["expr"],
  temporal_order: ["start", "end", "strict", "allow_null"],
  monotonic: ["column", "decreasing", "strict", "order_by", "group_by"],
  compare: ["a", "b", "tolerance", "relative"],
  referential: ["columns", "other", "other_columns"],
  [TABLE]: ["expr"],
};

export const fieldsOf = (type: string): readonly string[] => FIELDS[type] ?? [];

/** The types the form can write, among those of the catalog when it says them. */
export const ruleTypes = (use: RuleUse, known?: string[]): string[] => Object.keys(FIELDS)
  .filter((type) => (use === "assert" || type !== TABLE) && (!known?.length || known.includes(type)));

export const INCLUSIVE = ["both", "left", "right", "neither"] as const;

/** One end of a range: what is typed and what it is. */
export interface Edge {
  text: string;
  kind: "number" | "date" | "expr" | "text";
}

export type Outcome = "critical" | "warning" | "both" | "info";
export const OUTCOMES: Outcome[] = ["critical", "both", "warning", "info"];
export const SEVERITIES: Severity[] = ["critical", "warning", "info"];

/** The fields of the form. The ones a type does not have are ignored. */
export interface RuleDraft {
  type: string;
  name: string;
  columns: string[];
  column: string;
  /** One in each line. */
  values: string;
  min: Edge;
  max: Edge;
  inclusive: string;
  allow_null: boolean;
  pattern: string;
  full: boolean;
  expected: string;
  expr: string;
  start: string;
  end: string;
  strict: boolean;
  decreasing: boolean;
  group_by: string[];
  order_by: string[];
  a: string;
  b: string;
  tolerance: string;
  relative: boolean;
  other: string;
  /** One in each line; without any, those of this table. */
  other_columns: string;
  /** In percentages; null: the rule has limits instead. */
  threshold: string | null;
  outcome: Outcome;
  /** The percentage of rows that can fail before each thing happens. */
  limits: Record<Severity, string>;
  severity: Severity;
  /** The percentage of rows that can fail in ``validate``. */
  allowed: string;
}

const text = (value: unknown): string => (value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value));
const list = (value: unknown): string[] => (typeof value === "string" ? [value] : Array.isArray(value) ? value.map(text) : []);
const flag = (value: unknown, usual: boolean): boolean => (typeof value === "boolean" ? value : usual);
/** Without the noise of the binary numbers: 0.07 is 7 %, not 7.000000000000001. */
const tidy = (value: number): number => Number(value.toPrecision(12));

function edgeOf(value: unknown): Edge {
  if (value && typeof value === "object") {
    const { date, expr } = value as { date?: unknown; expr?: unknown };
    return date !== undefined ? { text: text(date), kind: "date" } : { text: text(expr), kind: "expr" };
  }
  return { text: text(value), kind: typeof value === "string" ? "text" : "number" };
}

export function draftOf(rule: Rule, use: RuleUse): RuleDraft {
  const limits = (rule.limits ?? {}) as Partial<Record<Severity, number>>;
  const both = limits.critical !== undefined && limits.warning !== undefined;
  const columns = rule.columns !== undefined ? list(rule.columns) : list(rule.column);
  return {
    type: rule.type,
    name: text(rule.name),
    columns,
    column: text(rule.column),
    values: list(rule.values).join("\n"),
    min: edgeOf(rule.min),
    max: edgeOf(rule.max),
    inclusive: text(rule.inclusive) || "both",
    allow_null: flag(rule.allow_null, true),
    pattern: text(rule.pattern),
    full: flag(rule.full, true),
    expected: text(rule.expected),
    expr: text(rule.expr),
    start: text(rule.start),
    end: text(rule.end),
    strict: flag(rule.strict, false),
    decreasing: flag(rule.decreasing, false),
    group_by: list(rule.group_by),
    order_by: list(rule.order_by),
    a: text(rule.a),
    b: text(rule.b),
    tolerance: text(rule.tolerance),
    relative: flag(rule.relative, false),
    other: text(rule.other),
    other_columns: list(rule.other_columns).join("\n"),
    threshold: rule.type === "completeness" && use === "assert" && rule.limits !== undefined ? null
      : String(tidy(Number(rule.threshold ?? 1) * 100)),
    outcome: both ? "both" : limits.warning !== undefined ? "warning" : limits.info !== undefined ? "info" : "critical",
    limits: { critical: String(limits.critical ?? 0), warning: String(limits.warning ?? 0), info: String(limits.info ?? 0) },
    severity: SEVERITIES.includes(rule.severity as Severity) ? rule.severity as Severity : "critical",
    allowed: String(rule.max_failed_pct ?? 0),
  };
}

export const newDraft = (type: string, use: RuleUse): RuleDraft => draftOf({ type }, use);

/** The limits a rule is asked for in the form. */
export const limitsOf = (outcome: Outcome): Severity[] => (outcome === "both" ? ["warning", "critical"] : [outcome]);

/** The codes of ``rules.errors``. */
export type RuleErrors = Record<string, "required" | "number" | "percentage" | "order" | "oneLimit" | "date" | "sameLength">;

const number = (value: string): number | null => {
  const read = Number(value.trim().replace(",", "."));
  return value.trim() && Number.isFinite(read) ? read : null;
};
const lines = (value: string) => [...new Set(value.split("\n").map((line) => line.trim()).filter(Boolean))];

/** The rule the form says, or what is wrong in it. ``was``: the one it was opened with, whose keys the form does not know
 *  stay. ``isText``: whether a column has words, and then a value such as 10 is one too. */
export function ruleOf(
  draft: RuleDraft, use: RuleUse, was?: Rule, isText: (column: string) => boolean = () => false,
): { rule: Rule; errors?: undefined } | { rule?: undefined; errors: RuleErrors } {
  const fields = fieldsOf(draft.type);
  const errors: RuleErrors = {};
  const known = new Set(["type", "name", "column", "limits", "severity", "max_failed_pct", ...Object.values(FIELDS).flat()]);
  const rule: Rule = {
    type: draft.type, ...(draft.name.trim() ? { name: draft.name.trim() } : {}),
    ...Object.fromEntries(Object.entries(was ?? {}).filter(([key]) => !known.has(key))),
  };
  const has = (field: string) => fields.includes(field);
  const needed = (field: "column" | "pattern" | "expected" | "expr" | "start" | "end" | "a" | "b" | "other") => {
    const value = draft[field].trim();
    if (!value) errors[field] = "required";
    else rule[field] = value;
  };
  const percentage = (field: string, value: string): number => {
    const read = number(value);
    if (read === null) errors[field] = "number";
    else if (read < 0 || read > 100) errors[field] = "percentage";
    return read ?? 0;
  };

  if (has("columns")) {
    if (!draft.columns.length) errors.columns = "required";
    else if (draft.columns.length === 1 && !["unique", "referential"].includes(draft.type)) rule.column = draft.columns[0];
    else rule.columns = draft.columns;
  }
  for (const field of ["column", "expr", "pattern", "expected", "start", "end", "a", "b", "other"] as const) {
    if (has(field)) needed(field);
  }
  if (has("values")) {
    const values = lines(draft.values);
    const words = draft.columns.length > 0 && draft.columns.every(isText);
    if (!values.length) errors.values = "required";
    else rule.values = values.map((value) => (words ? value : jsonOrText(value)));
  }
  if (has("min")) {
    for (const end of ["min", "max"] as const) {
      const { text: typed, kind } = draft[end];
      if (!typed.trim()) continue;
      const read = number(typed);
      if (kind === "number" && read === null) errors[end] = "number";
      else if (kind === "date" && !/^\d{4}-\d{2}-\d{2}/.test(typed.trim())) errors[end] = "date";
      else rule[end] = kind === "number" ? read : kind === "text" ? typed.trim() : { [kind]: typed.trim() };
    }
    if (!draft.min.text.trim() && !draft.max.text.trim()) errors.min = "oneLimit";
    if (draft.inclusive !== "both") rule.inclusive = draft.inclusive;
  }
  if (has("allow_null") && !draft.allow_null) rule.allow_null = false;
  if (has("full") && !draft.full) rule.full = false;
  for (const field of ["strict", "decreasing", "relative"] as const) if (has(field) && draft[field]) rule[field] = true;
  for (const field of ["order_by", "group_by"] as const) if (has(field) && draft[field].length) rule[field] = draft[field];
  if (has("tolerance") && draft.tolerance.trim()) {
    const read = number(draft.tolerance);
    if (read === null || read < 0) errors.tolerance = "number";
    else if (read) rule.tolerance = read;
  }
  if (has("other_columns")) {
    const names = lines(draft.other_columns);
    if (names.length && names.length !== draft.columns.length) errors.other_columns = "sameLength";
    else if (names.length) rule.other_columns = names;
  }

  if (draft.type === TABLE) rule.severity = draft.severity;
  else if (has("threshold") && draft.threshold !== null) {
    const read = percentage("threshold", draft.threshold);
    if (read !== 100) rule.threshold = tidy(read / 100);
  } else if (use === "assert") {
    const asked = limitsOf(draft.outcome);
    rule.limits = Object.fromEntries(asked.map((severity) => [severity, percentage(severity, draft.limits[severity])]));
    const { warning, critical } = rule.limits as Partial<Record<Severity, number>>;
    if (warning !== undefined && critical !== undefined && !errors.warning && !errors.critical && warning >= critical) errors.critical = "order";
  } else {
    const read = percentage("allowed", draft.allowed);
    if (read) rule.max_failed_pct = read;
  }
  return Object.keys(errors).length ? { errors } : { rule };
}

const edgeText = (value: unknown): string => (value === undefined || value === null ? "" : edgeOf(value).text);

/** What a rule asks for, in words. */
export function ruleText(t: TFunction, rule: Rule): string {
  const columns = (rule.columns !== undefined ? list(rule.columns) : list(rule.column)).join(", ");
  const said = (key: string, more: Record<string, string> = {}) => t(`rules.says_${key}`, { columns, ...more });
  switch (rule.type) {
    case "rule":
    case TABLE:
      return text(rule.expr);
    case "in_set":
      return said("in_set", { values: list(rule.values).join(", ") });
    case "range": {
      const min = edgeText(rule.min);
      const max = edgeText(rule.max);
      return said(min && max ? "range" : min ? "range_min" : "range_max", { min, max });
    }
    case "regex":
      return said("regex", { pattern: text(rule.pattern) });
    case "dtype":
      return said("dtype", { type: t(`flow.type_${text(rule.expected)}`, { defaultValue: text(rule.expected) }) });
    case "completeness":
      return rule.limits ? said("not_null") : said("completeness", { percentage: String(tidy(Number(rule.threshold ?? 1) * 100)) });
    case "temporal_order":
      return said("temporal_order", { start: text(rule.start), end: text(rule.end) });
    case "monotonic":
      return said(rule.decreasing ? "monotonic_down" : "monotonic");
    case "compare":
      return said("compare", { a: text(rule.a), b: text(rule.b) });
    case "referential":
      return said("referential", { other: text(rule.other) });
    default:
      return rule.type in FIELDS ? said(rule.type) : rule.type;
  }
}

/** What each limit does, and from which percentage of rows. */
export const limitText = (t: TFunction, limits: Partial<Record<Severity, number>>): string => SEVERITIES
  .filter((severity) => limits[severity] !== undefined).reverse()
  .map((severity) => (limits[severity] ? t(`rules.over_${severity}`, { percentage: limits[severity] }) : t(`rules.then_${severity}`)))
  .join(" · ");

/** What happens when a rule is not met. */
export function outcomeText(t: TFunction, rule: Rule, use: RuleUse): string {
  if (rule.type === TABLE) return t(`rules.then_${text(rule.severity) || "critical"}`);
  if (use === "validate") {
    return rule.max_failed_pct ? t("rules.allows", { percentage: text(rule.max_failed_pct) }) : "";
  }
  return limitText(t, (rule.limits as Partial<Record<Severity, number>> | undefined) ?? { critical: 0 });
}

// -- the rules as text ------------------------------------------------------------------------------------------------

const SPACE = /[ \t\r\n]*/y;
const SCALAR = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
const KEY = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;

/** Where a JSON text stops being one, or null. The browsers do not all say it. */
export function jsonFault(source: string): number | null {
  let at = 0;
  const eat = (pattern: RegExp): boolean => {
    pattern.lastIndex = at;
    const found = pattern.exec(source);
    if (found) at = pattern.lastIndex;
    return found !== null;
  };
  const char = (wanted: string): boolean => {
    eat(SPACE);
    if (source[at] !== wanted) return false;
    at++;
    return true;
  };
  const items = (close: string, item: () => boolean): boolean => {
    if (char(close)) return true;
    do if (!item()) return false; while (char(","));
    return char(close);
  };
  const value = (): boolean => {
    if (char("[")) return items("]", value);
    if (char("{")) {
      return items("}", () => {
        eat(SPACE);
        return eat(KEY) && char(":") && value();
      });
    }
    return eat(SCALAR);
  };
  const whole = value();
  eat(SPACE);
  return whole && at === source.length ? null : at;
}

export type ReadRules = { rules: Rule[]; fault?: undefined } | { rules?: undefined; fault: { line: number; column: number; at: number } | null };

/** The rules a text says. ``fault``: where it is wrong; null: it is JSON, but not a list of rules. */
export function readRules(source: string): ReadRules {
  const at = jsonFault(source);
  if (at !== null) {
    const before = source.slice(0, at).split("\n");
    return { fault: { line: before.length, column: before.at(-1)!.length + 1, at } };
  }
  const read = JSON.parse(source) as unknown;
  const valid = Array.isArray(read) && read.every((item) => item && typeof item === "object" && typeof (item as Rule).type === "string");
  return valid ? { rules: read as Rule[] } : { fault: null };
}

export const rulesJson = (rules: Rule[]) => JSON.stringify(rules, null, 2);
