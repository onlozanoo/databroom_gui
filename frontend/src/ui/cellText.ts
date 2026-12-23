import type { CellValue } from "../api/types";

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
