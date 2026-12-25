/**
 * The nodes that choose a branch (``if``, ``switch``), take the one that ran (``select``) or check a table (``assert``):
 * what their configuration says and how a change leaves it. Pure functions; Core checks whatever is sent.
 */
import type { Binding, Parameter, ParameterType, Scalar } from "../../api/parameters";
import type { NodeBindings, NodeInputs, PortSpec, WorkflowDocument, WorkflowNode } from "../../api/workflows";
import type { Rule } from "../../operations/rules/rules";
import { typeOf } from "../../parameters/values";
import { COLLECTION, FOR_EACH, LOOP_INPUT, overOf, SHOW, shownRows, variableType } from "./loops";

export const IF = "if";
export const SWITCH = "switch";
export const SELECT = "select";
export const ASSERT = "assert";

/** They look at the table that reaches them each time: they can take measures of it, and are never frozen. */
export const LOOKING: ReadonlySet<string> = new Set([IF, SWITCH, ASSERT, SHOW]);
/** They give the table they get, in the engine it is in. */
export const PASSING: ReadonlySet<string> = new Set([IF, SWITCH, SELECT, ASSERT]);
/** No table can take the place of what they choose. */
export const CHOOSING: ReadonlySet<string> = new Set([IF, SWITCH, SELECT]);
/** They compute nothing: no engine, no result to keep and nothing to do when they fail. */
export const PLAIN: ReadonlySet<string> = new Set(["output", SHOW, COLLECTION, LOOP_INPUT]);

/** The value that a collection takes in each round. */
export const COLLECTED = "value";

/** What a ``switch`` by value looks at, its output when nothing matches, and those of its cases. */
export const DATUM = "value";
export const OTHER = "other";
const CASE = "case:";
export const casePort = (id: string) => CASE + id;
/** The types that can be told to be the same: a decimal number cannot. */
export const DATUM_TYPES: ParameterType[] = ["string", "integer", "date", "bool"];

/** The name that stands for how many rows there are, unless it is given another value. */
export const ROWS = "n_rows";
const SIZE: Binding = { measure: "size", type: "integer" };
export const HAS_ROWS = `${ROWS} > 0`;

export type SwitchMode = "value" | "conditions";
export const SWITCH_MODES: SwitchMode[] = ["value", "conditions"];

export interface Case {
  id: string;
  label?: string;
  values?: Scalar[];
  condition?: string;
  [key: string]: unknown;
}

export type Bindings = Record<string, Binding>;

/** A configuration and the values its names are given. */
export interface Settings {
  config: Record<string, unknown>;
  bindings: Bindings;
}

/** What a change makes of a node, as it is when its turn comes: others may be on their way. Without ``bindings``, the
 *  ones it has. A text says why it cannot be made, and null that there is nothing to change. */
export type Reconfigure = (node: WorkflowNode) => (Pick<Settings, "config"> & Partial<Settings>) | string | null;

export const switchMode = (node: WorkflowNode): SwitchMode => (node.config.mode === "conditions" ? "conditions" : "value");

const isCase = (item: unknown): item is Case => typeof (item as Case | null)?.id === "string";
export const casesOf = (node: WorkflowNode): Case[] => (Array.isArray(node.config.cases) ? node.config.cases.filter(isCase) : []);

/** The case an output is of. */
export const caseOf = (node: WorkflowNode, port: string): Case | undefined =>
  (port.startsWith(CASE) ? casesOf(node).find((item) => casePort(item.id) === port) : undefined);

export const newCaseId = () => `c_${Array.from(crypto.getRandomValues(new Uint8Array(4)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;

/** What a node of these kinds is configured with when it is put on the canvas. ``filled``: the name of the rule that
 *  every table is checked with. */
export function firstSettings(kind: string, name: string, filled: string): Settings | null {
  if (kind === IF) return { config: { condition: HAS_ROWS }, bindings: { [ROWS]: SIZE } };
  if (kind === SWITCH && name === "conditions") {
    return { config: { mode: name, cases: [{ id: newCaseId(), condition: HAS_ROWS }] }, bindings: { [ROWS]: SIZE } };
  }
  if (kind === SWITCH) return { config: { mode: "value", cases: [{ id: newCaseId(), values: [] }] }, bindings: {} };
  if (kind === SELECT) return { config: {}, bindings: {} };
  if (kind === SHOW) return { config: { rows: 5 }, bindings: {} };
  if (kind !== ASSERT) return null;
  return {
    config: { checks: [{ type: "table", name: filled, expr: HAS_ROWS, severity: "critical" }] }, bindings: { [ROWS]: SIZE },
  };
}

const port = (name: string): PortSpec => ({ name, type: "dataset", required: true, variadic: false, min: 1 });

/** The outputs of a ``switch``, whatever else is wrong with it. */
export const switchOutputs = (node: WorkflowNode): PortSpec[] =>
  [...new Set([...casesOf(node).map((item) => casePort(item.id)), OTHER])].map(port);

/** The inputs of the tables that the rules of an ``assert`` compare with. */
export const referenceInputs = (node: WorkflowNode): PortSpec[] => [...new Set(rulesOf(node)
  .flatMap((rule) => (rule.type === "referential" && typeof rule.other === "string" && rule.other ? [rule.other] : [])))]
  .map((name) => port(`ref:${name}`));

const isRule = (item: unknown): item is Rule => typeof (item as Rule | null)?.type === "string";
export const rulesOf = (node: WorkflowNode): Rule[] => (Array.isArray(node.config.checks) ? node.config.checks.filter(isRule) : []);

// -- names ------------------------------------------------------------------------------------------------------------

const QUOTED = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`/g;

/** Whether an expression uses a name, and not only a text that has it. */
export const mentions = (text: unknown, name: string): boolean => typeof text === "string"
  && ([...(text.replace(QUOTED, " ").match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? [])] as string[]).includes(name);

/** The names of a node that have to be given a value: those of what is about the whole table, which has no columns. */
export function neededNames(node: WorkflowNode, takes: NodeBindings): string[] {
  if (node.kind === SWITCH && switchMode(node) === "value") return [DATUM];
  if (node.kind === COLLECTION) return [COLLECTED];
  if (node.kind === IF || node.kind === SWITCH || node.kind === SHOW) return takes.names;
  if (node.kind !== ASSERT) return [];
  const conditions = rulesOf(node).filter((rule) => rule.type === "table").map((rule) => rule.expr);
  return takes.names.filter((name) => conditions.some((text) => mentions(text, name)));
}

/** The values of a node for the names it uses now: those it had, and the ones that go without saying (how many rows
 *  there are, and the parameter of the same name). ``lacking``: the names that still need one. */
export function valuesFor(
  node: WorkflowNode, takes: NodeBindings | undefined, parameters: Parameter[],
): { bindings: Bindings; lacking: string[] } {
  const had = node.bindings ?? {};
  if (!LOOKING.has(node.kind) || !takes) return { bindings: had, lacking: [] };
  const needed = neededNames(node, takes);
  const used = new Set([...needed, ...takes.names]);
  const bindings: Bindings = Object.fromEntries(Object.entries(had).filter(([name]) => used.has(name)));
  const lacking: string[] = [];
  for (const name of needed) {
    if (bindings[name]) continue;
    if (name === ROWS) bindings[name] = SIZE;
    else if (name !== DATUM && parameters.some((item) => item.id === name)) bindings[name] = { parameter: name };
    else lacking.push(name);
  }
  return { bindings, lacking };
}

/** The node without what is still to be written, to tell what is wrong with the rest; null: nothing is written yet. */
export function written(node: WorkflowNode): WorkflowNode | null {
  if (node.kind === IF) return String(node.config.condition ?? "").trim() ? node : null;
  if (node.kind === SHOW) return String(node.config.text ?? "").trim() || shownRows(node) ? node : null;
  if (node.kind === FOR_EACH) {
    const over = overOf(node);
    const lacks = (over.kind === "groups" && !over.column) || (over.kind === "values" && !over.values.length);
    // the rest is told with something in its place
    return lacks ? { ...node, config: { ...node.config, over: { kind: "groups", column: "?", type: variableType(node) } } } : node;
  }
  if (node.kind === "output" && node.config.shape === "columns" && !node.config.value) {
    return { ...node, config: { ...node.config, value: "?" } };
  }
  if (node.kind !== SWITCH) return node;
  const cases = casesOf(node).filter((item) => (switchMode(node) === "value" ? item.values?.length : item.condition?.trim()));
  return cases.length ? { ...node, config: { ...node.config, cases } } : null;
}

/** ``bindings`` with something in the place of each value that is lacking, so that the rest can be checked. */
export const withPlaces = (bindings: Bindings, lacking: string[]): Bindings =>
  ({ ...bindings, ...Object.fromEntries(lacking.map((name) => [name, { value: null }])) });

/** The type of what a binding gives, when it can be told. */
export function bindingType(document: WorkflowDocument, source: Binding | undefined): ParameterType | null {
  if (!source || "expression" in source) return null;
  if ("measure" in source) return source.type;
  if ("parameter" in source) return document.definition.parameters?.find((item) => item.id === source.parameter)?.type ?? null;
  if ("node" in source) {
    if (source.port !== undefined) return null; // a collection
    const type = document.definition.nodes.find((item) => item.id === source.node)?.config.type;
    return typeof type === "string" ? type as ParameterType : null;
  }
  return source.type ?? (source.value === null ? null : typeOf(source.value));
}

// -- from one mode of a switch to the other ---------------------------------------------------------------------------

/** A value as an expression writes it. */
export function literal(value: Scalar, type?: ParameterType | null): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return String(value);
  const text = `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n")}'`;
  return type === "date" ? `date(${text})` : text;
}

const NAME = String.raw`[\p{L}_][\p{L}\p{N}_]*`;
const TEXT = String.raw`'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"`;
const ONE = String.raw`(?:date\(\s*(?:${TEXT})\s*\)|${TEXT}|-?\d+(?![\d.])|True|False)`;
const EQUALS = new RegExp(String.raw`^\s*(${NAME})\s*==\s*(${ONE})\s*$`, "u");
const AMONG = new RegExp(String.raw`^\s*(${NAME})\s+in\s+\[\s*(${ONE}(?:\s*,\s*${ONE})*)\s*,?\s*\]\s*$`, "u");

function readLiteral(text: string): Scalar {
  if (text === "True" || text === "False") return text === "True";
  if (/^-?\d+$/.test(text)) return Number(text);
  const inside = text.startsWith("date") ? text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")).trim() : text;
  return inside.slice(1, -1).replace(/\\(.)/g, (_, char: string) => (char === "n" ? "\n" : char));
}

/** The name and the values of a condition that only asks whether something is one of them. */
export function readComparison(condition: string): { name: string; values: Scalar[] } | null {
  const one = EQUALS.exec(condition);
  if (one) return { name: one[1], values: [readLiteral(one[2])] };
  const several = AMONG.exec(condition);
  if (!several) return null;
  return { name: several[1], values: (several[2].match(new RegExp(ONE, "gu")) ?? []).map(readLiteral) };
}

/** A ``switch`` by value as one by conditions that chooses the same. */
export function toConditions(document: WorkflowDocument, node: WorkflowNode): Settings {
  const source = node.bindings?.[DATUM];
  const type = bindingType(document, source);
  const name = source && "parameter" in source ? source.parameter : DATUM;
  const cases = casesOf(node).map(({ values = [], ...rest }): Case => {
    const texts = values.map((value) => literal(value, type));
    return { ...rest, condition: !texts.length ? "" : texts.length === 1 ? `${name} == ${texts[0]}` : `${name} in [${texts.join(", ")}]` };
  });
  return { config: { ...node.config, mode: "conditions", cases }, bindings: source ? { [name]: source } : {} };
}

/** A ``switch`` by conditions as one by value, and the cases whose condition has no values to compare with (``lost``). */
export function toValues(document: WorkflowDocument, node: WorkflowNode): Settings & { lost: Case[] } {
  const comparable = (name: string) => {
    const type = bindingType(document, node.bindings?.[name]);
    return type === null || DATUM_TYPES.includes(type);
  };
  const read = casesOf(node).map((item) => ({ item, found: readComparison(item.condition ?? "") }));
  const name = read.find(({ found }) => found && comparable(found.name))?.found?.name;
  const lost: Case[] = [];
  const taken = new Set<Scalar>();
  const cases = read.map(({ item, found }): Case => {
    const { condition = "", ...rest } = item;
    if (found && found.name === name) {
      // the first condition wins: a value is of the first case that has it
      const values = found.values.filter((value) => !taken.has(value));
      for (const value of values) taken.add(value);
      if (values.length === found.values.length) return { ...rest, values };
      lost.push(item);
      return { ...rest, values };
    }
    if (condition.trim()) lost.push(item);
    return { ...rest, values: [] };
  });
  const source = name === undefined ? undefined : node.bindings?.[name];
  return { config: { ...node.config, mode: "value", cases }, bindings: source ? { [DATUM]: source } : {}, lost };
}

/** The values of a case that are typed one in each line, for the type of what they are compared with. */
export function readValues(text: string, type: ParameterType | null): { values: Scalar[]; wrong: string | null } {
  const lines = [...new Set(text.split("\n").map((line) => line.trim()).filter(Boolean))];
  const values: Scalar[] = [];
  for (const line of lines) {
    const whole = /^[+-]?\d+$/.test(line);
    const yes = /^(true|false)$/i.test(line);
    if ((type === "integer" && !whole) || (type === "bool" && !yes)
      || (type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(line))) return { values, wrong: line };
    if (type === "string" || type === "date") values.push(line);
    else if (type !== "bool" && whole) values.push(Number(line));
    else if (type !== "integer" && yes) values.push(line.toLowerCase() === "true");
    else values.push(line);
  }
  return { values, wrong: null };
}

// -- the columns of branches that may not run -------------------------------------------------------------------------

export const COLUMN_TYPES = ["numeric", "integer", "float", "text", "boolean", "datetime", "category"] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export interface ExpectedColumn {
  name: string;
  type: ColumnType;
}

export const expectedOf = (node: WorkflowNode): ExpectedColumn[] | null =>
  (Array.isArray(node.config.expected_columns) ? node.config.expected_columns as ExpectedColumn[] : null);

/** The type of a column, from the name its engine gives it. */
export function columnCategory(dtype: string): ColumnType {
  const name = dtype.toLowerCase();
  if (name.startsWith("bool")) return "boolean";
  if (/^u?int/.test(name)) return "integer";
  if (/^(float|decimal)/.test(name)) return "float";
  if (name.startsWith("date")) return "datetime";
  return /^(categor|enum)/.test(name) ? "category" : "text";
}

const isNumber = (type: ColumnType) => type === "integer" || type === "float" || type === "numeric";

/** The columns of every branch, in the order they appear: what ``expected_columns`` is proposed. */
export function proposedColumns(inputs: NodeInputs["inputs"]): ExpectedColumn[] {
  const found = new Map<string, ColumnType>();
  for (const { columns } of inputs) {
    for (const { name, dtype } of columns ?? []) {
      const type = columnCategory(dtype);
      const known = found.get(name);
      if (known === undefined) found.set(name, type);
      else if (known !== type && isNumber(known) && isNumber(type)) found.set(name, "numeric");
    }
  }
  return [...found].map(([name, type]) => ({ name, type }));
}

export interface ColumnDifference {
  name: string;
  /** The branches (nodes) that do not have it. */
  missing: string[];
  /** Its types, when they are not the same in all. */
  types: ColumnType[];
}

/** The columns that not every branch has, or not with the same type. Nothing until those of two are known. */
export function columnDifferences(inputs: NodeInputs["inputs"]): ColumnDifference[] {
  const known = inputs.filter((input) => input.columns !== null);
  if (known.length < 2) return [];
  return proposedColumns(known).flatMap(({ name }) => {
    const missing = known.filter((input) => !input.columns!.some((column) => column.name === name)).map((input) => input.node);
    const types = [...new Set(known.flatMap((input) =>
      input.columns!.filter((column) => column.name === name).map((column) => columnCategory(column.dtype))))];
    return missing.length || types.length > 1 ? [{ name, missing, types: types.length > 1 ? types : [] }] : [];
  });
}
