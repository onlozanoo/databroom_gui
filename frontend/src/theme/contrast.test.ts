import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(join(HERE, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = read("./tokens.css");
const table = read("../modules/data-cleaning/DataTable.module.css");
const SOURCES = join(HERE, "..");

/**
 * DESIGN_GUIDE section 9: contrast checked in both themes, text 4.5:1, controls and focus 3:1 (WCAG 2.1 AA).
 * The colors are read from tokens.css and from the table's selection backgrounds, which mix two tokens.
 */

type Palette = Record<string, string>;

/** The ``--name: value`` of a theme's block, with ``var(--x)`` resolved. */
function palette(selector: string): Palette {
  const start = tokens.indexOf(selector);
  const block = tokens.slice(tokens.indexOf("{", start) + 1, tokens.indexOf("}", start));
  const raw: Palette = {};
  for (const [, name, value] of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) raw[name] = value.trim();
  const resolve = (value: string): string => value.replace(/var\(--([\w-]+)\)/, (_, name: string) => resolve(raw[name]));
  return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, resolve(value)]));
}

const THEMES: Record<string, Palette> = { light: palette('[data-theme="light"]'), dark: palette('[data-theme="dark"]') };

function rgb(hex: string): number[] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16));
}

function luminance(color: number[]): number {
  const [r, g, b] = color.map((part) => {
    const c = part / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: number[], b: number[]): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** The declarations of the table's rules for ``selector`` (one of their selectors), joined. */
function rules(selector: string): string {
  return [...table.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(([, selectors]) => selectors.split(",").some((item) => item.trim() === selector))
    .map(([, , body]) => body)
    .join(";");
}

/** The token a rule of ``selector`` colors its text with, or ``fallback``. */
function textColor(selector: string, fallback: string): string {
  return rules(selector).match(/(?:^|;)\s*color:\s*var\(--([\w-]+)\)/)?.[1] ?? fallback;
}

/** ``color-mix(in srgb, var(--a) N%, var(--b))`` of the table rule ``selector``, in a theme. */
function mixed(selector: string, theme: Palette): number[] {
  const match = rules(selector).match(/color-mix\(in srgb, var\(--([\w-]+)\) (\d+)%, var\(--([\w-]+)\)\)/);
  if (!match) throw new Error(`No color-mix background in ${selector}`);
  const [, first, share, second] = match;
  const part = Number(share) / 100;
  const [a, b] = [rgb(theme[first]), rgb(theme[second])];
  return a.map((value, index) => Math.round(value * part + b[index] * (1 - part)));
}

const TEXT = ["ink", "muted", "accent", "warn", "error", "code-string", "code-number", "code-comment", "code-keyword"];
const BACKGROUNDS = ["bg", "surface", "surface-alt"];

describe("dimmed text", () => {
  it("is not dimmed with an opacity, which takes the muted text below 4.5:1 (disabled controls may be)", () => {
    const dimmed: string[] = [];
    const files = readdirSync(SOURCES, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"));
    for (const file of files) {
      for (const [, selectors, body] of read(join("..", file)).matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const opacity = body.match(/(?:^|;)\s*opacity:\s*([\d.]+)/);
        const disabled = selectors.split(",").every((selector) => /:disabled|\[disabled\]|\[data-disabled\]/.test(selector));
        if (opacity && Number(opacity[1]) < 1 && !disabled) dimmed.push(`${file}: ${selectors.trim()}`);
      }
    }
    expect(files.length).toBeGreaterThan(10);
    expect(dimmed).toEqual([]);
  });
});

describe.each(Object.entries(THEMES))("contrast of the %s theme", (_, theme) => {
  const color = (name: string) => rgb(theme[name]);

  it.each(TEXT)("text in %s is 4.5:1 on every background", (name) => {
    for (const background of BACKGROUNDS) expect(ratio(color(name), color(background)), `${name} on ${background}`).toBeGreaterThanOrEqual(4.5);
  });

  it("text on the accent and the brand is 4.5:1", () => {
    expect(ratio(color("on-accent"), color("accent"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(color("on-brand"), color("brand"))).toBeGreaterThanOrEqual(4.5);
  });

  it("controls and focus are 3:1 on every background", () => {
    // accent: primary buttons, selection and the focus ring; muted: the borders of controls
    for (const name of ["accent", "muted"]) {
      for (const background of BACKGROUNDS) expect(ratio(color(name), color(background)), `${name} on ${background}`).toBeGreaterThanOrEqual(3);
    }
  });

  it.each([
    // the table's selection: what is written on each background
    [".table td.selected", ["ink", "muted"]], // cells, and null in muted
    [".table td.selected.active", ["ink", "muted"]],
    // the column's name, its type and its nulls (their own color, unless the marked header gives them another)
    ...[".table thead th.headerMarked", ".table thead th.headerFull"].map((header): [string, string[]] => [
      header,
      ["ink", ...[".dtype", ".complete", ".missing"].map((part) => textColor(`${header} ${part}`, textColor(part, "ink")))],
    ]),
  ])("text on %s is 4.5:1", (selector, names) => {
    const background = mixed(selector as string, theme);
    for (const name of names as string[]) expect(ratio(color(name), background), name).toBeGreaterThanOrEqual(4.5);
  });
});
