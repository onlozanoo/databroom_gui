import type { Plugin } from "postcss";

/** Pixels of 1rem at 100 % (src/theme/scale.ts sets the root font size: 16 px at 100 %, 12.8 px at 80 %). */
const ROOT = 16;
/** Smaller lengths stay in px: borders, focus outlines and hairline gaps look the same at every size. */
const SMALLEST = 4;

const PX = /(?<![\w.#-])(-?)(\d+(?:\.\d+)?|\.\d+)px\b/g;

/** ``12px 1px`` -> ``0.75rem 1px``. Text in quotes and urls are left as they are. */
export function pxToRem(value: string): string {
  if (!value.includes("px")) return value;
  return value
    .split(/("[^"]*"|'[^']*'|url\([^)]*\))/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part.replace(PX, (length: string, sign: string, digits: string) =>
            Number(digits) < SMALLEST ? length : `${sign}${Number((Number(digits) / ROOT).toFixed(5))}rem`,
          ),
    )
    .join("");
}

/**
 * The stylesheets are written in px, the unit of DESIGN_GUIDE, and compiled to rem, so the whole interface follows the
 * root font size. Conditions (``@media``, ``@container``) are not declarations and keep what they say.
 */
export const pxToRemPlugin: Plugin = {
  postcssPlugin: "databroom-px-to-rem",
  Declaration(declaration) {
    const value = pxToRem(declaration.value);
    if (value !== declaration.value) declaration.value = value;
  },
};
