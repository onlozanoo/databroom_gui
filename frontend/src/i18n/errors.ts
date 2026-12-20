import type { TFunction } from "i18next";

import { ApiError } from "../api/client";
import type { StepIssue } from "../api/types";

/** Codes of what happens to the user's functions, whose message is built from ``details``. */
const FUNCTION_CODES = ["untrusted_code", "function_failed", "function_cancelled", "function_timed_out"];

function functionText(t: TFunction, code: string, message: string, details: Record<string, unknown>): string {
  const line = code === "function_failed" && details.line ? "_line" : ""; // "line 7: KeyError: 'total'"
  return t(`errors.${code}${line}`, { message, ...details, defaultValue: message });
}

/** Localized text for a failing step: Core's message, or what happened to the function of the user it runs. */
export function issueText(t: TFunction, issue: StepIssue): string {
  if (!issue.code || !FUNCTION_CODES.includes(issue.code)) return issue.message;
  return functionText(t, issue.code, issue.message, issue.details ?? {});
}

/** Localized text for an error thrown by the API client. */
export function errorText(t: TFunction, error: unknown): string {
  if (error instanceof ApiError && error.code !== "unknown") {
    const details = error.details ?? {};
    if (FUNCTION_CODES.includes(error.code)) return functionText(t, error.code, error.message, details);
    if (error.code === "missing_values" && Array.isArray(details.fields)) {
      return t("errors.missing_values", { fields: details.fields.join(", ") });
    }
    if (error.code === "invalid_function" && details.line) {
      return t("errors.invalid_function_line", { message: error.message, line: details.line });
    }
    if (error.code === "invalid_value") {
      // "Row 3, amount: 'abc' is not a number (and 2 more)"
      const category = String(details.category ?? "");
      const count = Number(details.count ?? 1);
      return t("errors.invalid_value", {
        row: Number(details.row ?? 0) + 1,
        column: details.column,
        value: details.value,
        reason: t(`cells.invalid_${category}`, { defaultValue: t("cells.invalid_other") }),
        more: count > 1 ? t("cells.more", { count: count - 1 }) : "",
        defaultValue: error.message,
      });
    }
    return t(`errors.${error.code}`, { message: error.message, ...details, defaultValue: error.message });
  }
  const message = error instanceof Error ? error.message : String(error);
  return t("errors.unknown", { message });
}
