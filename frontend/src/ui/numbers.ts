/** What is kept of a number that was typed: within its limits, and nothing when it is not a number. */
export const numberWithin = (min: number, max: number, fallback = "") => (text: string): string => {
  const value = Number(text.replace(",", "."));
  if (!text.trim() || !Number.isFinite(value)) return fallback;
  return String(Math.min(max, Math.max(min, Math.round(value))));
};
