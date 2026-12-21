import en from "../src/i18n/locales/en";
import es from "../src/i18n/locales/es";

/** The app's own texts in the language of the test's browser, so the journeys read what a user reads. */
export interface Texts {
  (key: string, values?: Record<string, string | number>): string;
  language: "en" | "es";
}

export function textsFor(locale: string): Texts {
  const language = locale.toLowerCase().startsWith("es") ? "es" : "en";
  const messages = language === "es" ? es : en;
  const plural = new Intl.PluralRules(language);
  const lookup = (key: string): unknown =>
    key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);

  const t = ((key: string, values: Record<string, string | number> = {}) => {
    let text = lookup(key);
    if (typeof values.count === "number") {
      const form = lookup(`${key}_${plural.select(values.count)}`) ?? lookup(`${key}_other`);
      if (form !== undefined) text = form;
    }
    if (typeof text !== "string") throw new Error(`There is no text "${key}" in ${language}`);
    return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
      if (!(name in values)) throw new Error(`The text "${key}" needs a value for ${name}`);
      return String(values[name]);
    });
  }) as Texts;
  t.language = language;
  return t;
}

/** A whole number as the app writes it (``toLocaleString`` of the language). */
export function number(t: Texts, value: number): string {
  return value.toLocaleString(t.language);
}

/** A text whose values ``names`` can be anything (a time, a path), as a pattern. */
export function pattern(t: Texts, key: string, names: string[], values: Record<string, string | number> = {}): RegExp {
  const MARK = "\u0000";
  const text = t(key, { ...values, ...Object.fromEntries(names.map((name) => [name, MARK])) });
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(MARK, ".+?"));
}
