/** Numbers and dates as the interface writes them, in the app's language. */

/** A date and an hour as they are said, or a dash when it is not known. */
export function formatMoment(value: string | null | undefined, locale: string): string {
  const date = new Date(value ?? "");
  return Number.isNaN(date.getTime()) ? "–" : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** Bytes as B, KB, MB or GB. */
export function formatSize(bytes: number, locale: string): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: unit ? 1 : 0 }).format(value)} ${units[unit]}`;
}

/** A percentage (0–100) with one decimal. Rounding never turns "a few" into 0 nor "almost all" into 100. */
export function formatPercent(percent: number, locale: string): string {
  const number = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  if (percent > 0 && percent < 0.1) return `< ${number.format(0.001)}`;
  if (percent < 100 && percent > 99.9) return `> ${number.format(0.999)}`;
  return number.format(percent / 100);
}
