import type { TFunction } from "i18next";

import { ApiError } from "../api/client";

/** Localized text for an error thrown by the API client. */
export function errorText(t: TFunction, error: unknown): string {
  if (error instanceof ApiError && error.code !== "unknown") {
    return t(`errors.${error.code}`, { message: error.message, defaultValue: error.message });
  }
  const message = error instanceof Error ? error.message : String(error);
  return t("errors.unknown", { message });
}
