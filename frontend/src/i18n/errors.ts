import type { TFunction } from "i18next";

import { ApiError } from "../api/client";

/** Localized text for an error thrown by the API client. */
export function errorText(t: TFunction, error: unknown): string {
  if (error instanceof ApiError && error.code !== "unknown") {
    const details = error.details ?? {};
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
