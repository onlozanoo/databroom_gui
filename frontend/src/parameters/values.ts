/** A value of a parameter between what is typed and what is kept. Pure functions; Core checks again whatever is sent. */
import type { TFunction } from "i18next";

import type { Parameter, ParameterType, Scalar, UsedParameter } from "../api/parameters";

/** What is typed for a value. ``empty``: it is null, whatever the text says. */
export interface Draft {
  text: string;
  empty: boolean;
}

/** The codes of ``operations.errors``. */
export interface ValueError {
  code: "required" | "integer" | "number" | "min" | "max";
  limit?: number | string;
}

export type Read = { value: Scalar; error?: undefined } | { value?: undefined; error: ValueError };

export const toDraft = (value: Scalar | undefined): Draft => ({
  text: value === null || value === undefined ? "" : String(value), empty: value === null,
});

/** The value a draft says for ``parameter``, within its limits. A text can be empty; nothing else can. */
export function readDraft(parameter: Pick<Parameter, "type" | "min" | "max">, draft: Draft): Read {
  if (draft.empty) return { value: null };
  const { type, min, max } = parameter;
  if (type === "string") return { value: draft.text };
  const text = draft.text.trim();
  if (!text) return { error: { code: "required" } };
  if (type === "bool") return { value: text === "true" };
  const value = type === "date" ? text : Number(text.replace(",", "."));
  if (typeof value === "number" && !Number.isFinite(value)) return { error: { code: "number" } };
  if (type === "integer" && !Number.isInteger(value)) return { error: { code: "integer" } };
  if (min !== undefined && value < min) return { error: { code: "min", limit: min } };
  if (max !== undefined && value > max) return { error: { code: "max", limit: max } };
  return { value };
}

/** A value in words. */
export function valueText(t: TFunction, value: Scalar | undefined): string {
  if (value === null || value === undefined) return t("parameters.null");
  if (typeof value === "boolean") return t(value ? "parameters.yes" : "parameters.no");
  return value === "" ? t("parameters.emptyText") : String(value);
}

/** What each parameter of a run was worth, and where that came from. */
export const usedText = (t: TFunction, items: UsedParameter[]): string => items
  .map(({ id, value, level }) => `${id} = ${valueText(t, value)}${level ? ` (${t(`parameters.level_${level}`)})` : ""}`).join(", ");

/** The type a value has by itself. */
export function typeOf(value: unknown): ParameterType {
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "float";
  return "string";
}

/** An ``integer`` can go where a ``float`` is taken, also as what a collection has (``list<integer>``), and nothing else
 *  changes of type. */
export const fits = (type: string, into: readonly string[]): boolean =>
  into.includes(type) || into.includes(type.replace(/integer(>?)$/, "float$1"));

/** ``items`` with ``parameter`` in the place of the one of its name, or at the end. */
export const withParameter = (items: Parameter[], parameter: Parameter): Parameter[] =>
  (items.some((item) => item.id === parameter.id)
    ? items.map((item) => (item.id === parameter.id ? parameter : item)) : [...items, parameter]);
