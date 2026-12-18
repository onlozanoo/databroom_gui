/**
 * Cell values as text for the inline editor, and the same type checks Core applies to typed or pasted text
 * (databroom.core.ops.editing.parse_cell_text). The backend has the final word; checking here gives the
 * user an immediate, translated message. Pure functions.
 */
import type { CellValue } from "../../api/types";

export type CellCategory = "integer" | "float" | "boolean" | "datetime" | "category" | "text";

/** Portable type of a pandas / polars dtype (Core ``dtype_category``). */
export function dtypeCategory(dtype: string): CellCategory {
  const text = dtype.toLowerCase();
  if (text === "bool" || text === "boolean") return "boolean";
  if (text.startsWith("int") || text.startsWith("uint")) return "integer";
  if (text.startsWith("float") || text.startsWith("decimal")) return "float";
  if (text.startsWith("datetime") || text.startsWith("date")) return "datetime";
  if (text.startsWith("categorical") || text.startsWith("category") || text.startsWith("enum")) return "category";
  return "text";
}

/** What the editor starts with: the value as the user would type it (dates without "T" and empty time). */
export function editText(value: CellValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") {
    const date = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d+)?$/);
    if (date) {
      const fraction = (date[3] ?? "").replace(/0+$/, "");
      if (date[2] === "00:00:00" && fraction.length <= 1) return date[1];
      return `${date[1]} ${date[2]}${fraction.length > 1 ? fraction : ""}`;
    }
  }
  return String(value);
}

const TRUE_STRINGS = new Set(["true", "1", "yes", "y", "si", "sí", "t"]);
const FALSE_STRINGS = new Set(["false", "0", "no", "n", "f"]);
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;

function validDate(text: string): boolean {
  const match = text.match(ISO_DATE);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;
  if (match[4] !== undefined && (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6] ?? 0) > 59)) {
    return false;
  }
  return true;
}

/**
 * Whether ``text`` fits a column of ``category``: null when it does (empty text empties the cell), else
 * the category, the key of the message (cells.invalid_<category>).
 */
export function invalidReason(text: string, category: CellCategory): CellCategory | null {
  const stripped = text.trim();
  if (stripped === "") return null;
  switch (category) {
    case "integer": {
      if (/^[+-]?\d+$/.test(stripped)) return null;
      const number = NUMBER.test(stripped) ? Number(stripped) : NaN;
      return Number.isFinite(number) && Number.isInteger(number) ? null : "integer";
    }
    case "float":
      return NUMBER.test(stripped) || stripped.toLowerCase() === "nan" ? null : "float";
    case "boolean": {
      const lower = stripped.toLowerCase();
      return TRUE_STRINGS.has(lower) || FALSE_STRINGS.has(lower) ? null : "boolean";
    }
    case "datetime":
      return validDate(stripped) ? null : "datetime";
    default:
      return null;
  }
}

/** A string literal of the expression language (single quotes, backslash escapes). */
function stringLiteral(text: string): string {
  return `'${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/** A column name in an expression: bare when it is an identifier, else in backticks. */
export function columnRef(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `\`${name.replace(/`/g, "")}\``;
}

/** Condition "column equals this value" in the expression language (null: is_null). */
export function equalsCondition(column: string, value: CellValue, category: CellCategory): string {
  const ref = columnRef(column);
  if (value === null) return `is_null(${ref})`;
  if (typeof value === "boolean") return `${ref} == ${value ? "True" : "False"}`;
  if (typeof value === "number") return `${ref} == ${value}`;
  if (category === "datetime") return `${ref} == date(${stringLiteral(editText(value).replace(" ", "T"))})`;
  return `${ref} == ${stringLiteral(String(value))}`;
}
