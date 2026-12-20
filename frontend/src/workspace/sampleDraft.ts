import { useTranslation } from "react-i18next";

import type { SampleTake } from "../api/types";

export const SAMPLE_TAKES: SampleTake[] = ["first", "last", "random"];

const TINY_STOPS = [5, 10, 25, 50, 100, 250, 500];
const SMALL_STOPS = [100, 1_000];
const STOPS = [
  10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000, 25_000_000, 50_000_000,
  100_000_000,
];
/** Largest stop before "all" when the rows of the file are not known. */
const UNKNOWN_MAX = 1_000_000;

/** Seeds the app suggests are under this: short enough to write down. */
const SUGGESTED_SEEDS = 1_000_000;

/** What the controls hold: the number and the seed as written, and which rows. */
export interface SampleDraft {
  text: string;
  take: SampleTake;
  /** Only counts for random rows. */
  seed: string;
}

/** Rows to ask for: ``rows`` 0 = every row. ``seed``: of random rows. */
export interface SampleRequest {
  rows: number;
  take: SampleTake;
  seed?: number;
}

export const newSeed = (): string => String(Math.floor(Math.random() * SUGGESTED_SEEDS));

/** Numbers of rows the slider stops at; after the last one comes "all". */
export function sliderStops(total: number | null): number[] {
  if (total === null) return STOPS.filter((stop) => stop <= UNKNOWN_MAX);
  const stops = total > 100_000 ? STOPS : total > 1_000 ? [...SMALL_STOPS, ...STOPS] : TINY_STOPS;
  return stops.filter((stop) => stop < total);
}

/** A whole number of rows, with or without thousands separators (137500, 137.500, 137,500, 137 500). */
export function parseRows(text: string): number | null {
  const value = text.trim();
  if (!/^\d+$/.test(value) && !/^\d{1,3}([.,'’\s])\d{3}(\1\d{3})*$/.test(value)) return null;
  const rows = Number(value.replace(/\D/g, ""));
  return Number.isSafeInteger(rows) ? rows : null;
}

/** A seed as written: a whole number, 0 or more. */
export function parseSeed(text: string): number | null {
  const value = text.trim();
  const seed = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(seed) ? seed : null;
}

/** The number of rows written (0 = every row); null when it is not one. */
export function readRows(text: string, total: number | null, allWord: string): number | null {
  if (text.trim().toLowerCase() === allWord.toLowerCase()) return 0;
  const rows = parseRows(text);
  if (rows === null || rows < 1) return null;
  return total !== null && rows >= total ? 0 : rows;
}

/** The request the controls stand for; null when the number of rows or the seed is not valid. */
export function readDraft(draft: SampleDraft, total: number | null, allWord: string): SampleRequest | null {
  const rows = readRows(draft.text, total, allWord);
  if (rows === null) return null;
  if (rows === 0 || draft.take !== "random") return { rows, take: draft.take };
  const seed = parseSeed(draft.seed);
  return seed === null ? null : { rows, take: draft.take, seed };
}

/** Position of the slider for a number of rows: the nearest stop, or the end for all (0). */
export function nearestStop(rows: number, stops: number[]): number {
  if (rows === 0) return stops.length;
  let best = 0;
  stops.forEach((stop, index) => {
    if (Math.abs(stop - rows) < Math.abs(stops[best] - rows)) best = index;
  });
  return best;
}

/** Sentences that say which rows and how many: "first 100,000 of 5,000,000 rows", "100,000 random rows"... */
export function useSampleText() {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  return (sample: { rows: number; take: SampleTake }, total?: number | null) =>
    total
      ? t(`sample.${sample.take}Of`, { rows: number.format(sample.rows), total: number.format(total) })
      : t(`sample.${sample.take}`, { rows: number.format(sample.rows) });
}
