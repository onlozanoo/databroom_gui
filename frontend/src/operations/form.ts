/**
 * Declarative operation forms: field state built from a Core ``Param`` schema and turned back into the
 * ``kwargs`` of a step. Pure functions (no React), so the rules are tested on their own.
 *
 * Text conventions follow the legacy Streamlit forms: ``any`` values and list items are read as JSON when
 * they parse (``0``, ``true``, ``{"a": 1}``) and as plain text otherwise; a condition that starts with
 * ``[`` or ``{`` is the JSON DSL, anything else an expression.
 */
import type { Operation, OperationParam } from "../api/types";

export type MappingRow = [string, string];
export type FieldValue = string | string[] | boolean | MappingRow[];
export type FormValues = Record<string, FieldValue>;

/** Error codes, translated by the dialog (operations.errors.<code>). */
export type FieldError =
  | { code: "required" | "integer" | "number" | "json" | "emptyKey" | "duplicateKey" }
  | { code: "min" | "max"; limit: number };

/** Kinds the GUI can render; an operation with any other kind is not offered. ``dataset`` / ``datasets``
 * name other datasets of the project (or snapshots) by id / alias. */
export const SUPPORTED_KINDS = new Set([
  "column", "columns", "new_column", "str", "int", "float", "bool", "choice", "mapping", "list",
  "condition", "expression", "any", "dataset", "datasets",
]);

/** Operation kinds offered in the toolbar: transformations, and join / concat (menu Combine). */
const OFFERED_KINDS = new Set(["transform", "integration"]);

/** Operations made by other means than their form: cells are edited and rows removed in the table itself. */
export const TABLE_ONLY = new Set(["edit_cells", "remove_rows"]);

/** Operations offered in the toolbar menus: data transformations that a form can ask for. */
export function isOffered(operation: Operation): boolean {
  return OFFERED_KINDS.has(operation.kind) && hasForm(operation);
}

/** Current operations whose parameters all have a field. */
export function hasForm(operation: Operation): boolean {
  return (
    !TABLE_ONLY.has(operation.name) &&
    !operation.deprecated_by &&
    operation.params.every((param) => SUPPORTED_KINDS.has(param.kind))
  );
}

/** A JSON value as text for a field (strings stay as they are). */
export function asText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Text typed by the user: JSON when it parses, else the text itself. */
export function jsonOrText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Initial state of a field: the Core default (columns only when the data has them). */
export function initialValue(param: OperationParam, columns: string[]): FieldValue {
  const value = param.default;
  switch (param.kind) {
    case "column":
      return typeof value === "string" && columns.includes(value) ? value : "";
    case "columns": {
      const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
      // must_exist false (e.g. the other dataset's keys of a join): kept even if this data lacks them
      return items.filter((item): item is string => typeof item === "string" && (!param.must_exist || columns.includes(item)));
    }
    case "dataset":
      return typeof value === "string" ? value : "";
    case "datasets":
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
    case "bool":
      return Boolean(value);
    case "choice":
      return value === null || value === undefined ? "" : String(value);
    case "mapping":
      return value && typeof value === "object" && !Array.isArray(value)
        ? Object.entries(value as Record<string, unknown>).map(([key, item]): MappingRow => [key, asText(item)])
        : [];
    case "list":
      return Array.isArray(value) ? value.map(asText) : [];
    default:
      return asText(value);
  }
}

export function initialValues(operation: Operation, columns: string[]): FormValues {
  return Object.fromEntries(operation.params.map((param) => [param.name, initialValue(param, columns)]));
}

/**
 * Fields filled with the parameters of a recorded step (editing it); a parameter the step does not set
 * keeps its Core default. Columns the data before the step does not have are left out, like defaults.
 */
export function valuesFromKwargs(
  operation: Operation,
  kwargs: Record<string, unknown>,
  columns: string[] | ((param: OperationParam) => string[]),
): FormValues {
  return Object.fromEntries(
    operation.params.map((param) => [
      param.name,
      initialValue(
        param.name in kwargs ? { ...param, default: kwargs[param.name] } : param,
        typeof columns === "function" ? columns(param) : columns,
      ),
    ]),
  );
}

/**
 * The fields of a function being written, filled with what the user typed in them: a field that is new or whose type
 * changed starts again from its default.
 */
export function keptValues(operation: Operation, typed: FormValues, columns: string[]): FormValues {
  const shape = (value: FieldValue) => (Array.isArray(value) ? "list" : typeof value);
  return Object.fromEntries(
    operation.params.map((param) => {
      const initial = initialValue(param, columns);
      const value = typed[param.name];
      return [param.name, value !== undefined && shape(value) === shape(initial) ? value : initial];
    }),
  );
}

/** A recorded step can be edited in its form: a known, offered operation recorded with named parameters. */
export function isEditable(step: { function: string; args: unknown[] }, operation: Operation | undefined): boolean {
  return Boolean(operation && isOffered(operation) && (step.args ?? []).length === 0);
}

const OMIT = Symbol("omit");
type Parsed = unknown | typeof OMIT;

class InvalidField extends Error {
  constructor(readonly error: FieldError) {
    super(error.code);
  }
}

function parseNumber(param: OperationParam, text: string): number {
  const number = Number(text);
  if (!Number.isFinite(number)) throw new InvalidField({ code: "number" });
  if (param.kind === "int" && !Number.isInteger(number)) throw new InvalidField({ code: "integer" });
  if (param.min !== null && number < param.min) throw new InvalidField({ code: "min", limit: param.min });
  if (param.max !== null && number > param.max) throw new InvalidField({ code: "max", limit: param.max });
  return number;
}

function parseField(param: OperationParam, value: FieldValue, exact: boolean): Parsed {
  if (exact && param.kind === "str" && !param.required) return String(value); // "" is a value, unlike the default
  switch (param.kind) {
    case "bool":
      return Boolean(value);
    case "columns":
    case "datasets":
      return (value as string[]).length ? value : OMIT;
    case "choice": {
      if (value === "") return OMIT;
      return param.choices.find((choice) => String(choice) === value) ?? value;
    }
    case "mapping": {
      const result: Record<string, string> = {};
      for (const [rawKey, item] of value as MappingRow[]) {
        const key = rawKey.trim();
        if (!key && !item.trim()) continue;
        if (!key) throw new InvalidField({ code: "emptyKey" });
        if (key in result) throw new InvalidField({ code: "duplicateKey" });
        result[key] = item;
      }
      return Object.keys(result).length ? result : OMIT;
    }
    case "list": {
      const items = (value as string[]).map((item) => item.trim()).filter(Boolean);
      return items.length ? items.map(jsonOrText) : OMIT;
    }
  }
  const text = String(value).trim();
  if (text === "") return OMIT;
  switch (param.kind) {
    case "int":
    case "float":
      return parseNumber(param, text);
    case "any":
      return jsonOrText(text);
    case "condition":
      if (text.startsWith("[") || text.startsWith("{")) {
        try {
          return JSON.parse(text);
        } catch {
          throw new InvalidField({ code: "json" });
        }
      }
      return text;
    default: // column, new_column, str, expression, dataset
      return text;
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The step's kwargs, or the errors per parameter. Optional values equal to their default are left out,
 * so the recorded step stays short and keeps following Core's defaults.
 * ``exact``: text goes as it is written, with its spaces, and an emptied field is an empty text (the functions of the
 * user); otherwise it is trimmed and an empty field means the default.
 */
export function buildKwargs(
  operation: Pick<Operation, "params">,
  values: FormValues,
  exact = false,
): { kwargs: Record<string, unknown> | null; errors: Record<string, FieldError> } {
  const kwargs: Record<string, unknown> = {};
  const errors: Record<string, FieldError> = {};
  for (const param of operation.params) {
    let parsed: Parsed;
    try {
      parsed = parseField(param, values[param.name] ?? initialValue(param, []), exact);
    } catch (error) {
      if (error instanceof InvalidField) {
        errors[param.name] = error.error;
        continue;
      }
      throw error;
    }
    if (parsed === OMIT) {
      if (param.required) errors[param.name] = { code: "required" };
      continue;
    }
    if (!param.required && (same(parsed, param.default) || (parsed === "" && param.default === null))) continue;
    kwargs[param.name] = parsed;
  }
  return { kwargs: Object.keys(errors).length ? null : kwargs, errors };
}
