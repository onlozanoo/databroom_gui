import { MACRO } from "../api/custom";
import type { MacroDefinition, Step } from "../api/types";
import { stepValues } from "./own";

export function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(formatValue).join(", ");
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => `${key} → ${formatValue(item)}`)
      .join(", ");
  }
  return String(value);
}

/** Short, readable parameters of a step (the full step is in the manifest). */
export function stepDetail(step: Pick<Step, "function" | "kwargs">): string {
  const entries = Object.entries(stepValues(step));
  if (entries.length === 1) return formatValue(entries[0][1]);
  const fields = step.function === MACRO ? (step.kwargs.definition as MacroDefinition | undefined)?.fields : undefined;
  const label = (key: string) => fields?.find((field) => field.name === key)?.label ?? key;
  return entries.map(([key, value]) => `${label(key)}: ${formatValue(value)}`).join(" · ");
}
