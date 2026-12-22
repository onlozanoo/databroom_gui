import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { pxToRem } from "../../pxToRem";
import { initScale, rem, resolveScale, SCALE_STORAGE_KEY, SCALES, useScale } from "./scale";

const rootSize = () => document.documentElement.style.fontSize;
const screenOf = (height: number) => vi.stubGlobal("screen", { height });

afterEach(() => {
  vi.unstubAllGlobals();
  useScale.setState({ preference: "auto", scale: 1 });
  document.documentElement.style.fontSize = "";
});

describe("interface size", () => {
  it("is automatic by the height of the screen", () => {
    for (const [height, scale] of [[720, 0.8], [768, 0.8], [800, 0.8], [864, 0.9], [900, 0.9], [960, 0.9], [1050, 1], [1080, 1], [1440, 1], [0, 1]]) {
      expect(resolveScale("auto", height), String(height)).toBe(scale);
    }
    for (const [preference, scale] of [["100", 1], ["90", 0.9], ["80", 0.8]] as const) {
      for (const height of [720, 1080]) expect(resolveScale(preference, height)).toBe(scale);
    }
  });

  it("applies and remembers the chosen size", () => {
    useScale.getState().setPreference("80");
    expect(rootSize()).toBe("12.8px");
    expect(useScale.getState().scale).toBe(0.8);
    expect(localStorage.getItem(SCALE_STORAGE_KEY)).toBe("80");
    useScale.getState().setPreference("100");
    expect(rootSize()).toBe("16px");
  });

  it("follows the screen the window is moved to, only while it is automatic", () => {
    screenOf(1080);
    const stop = initScale();
    expect(rootSize()).toBe("16px");
    screenOf(720);
    window.dispatchEvent(new Event("resize"));
    expect(rootSize()).toBe("12.8px");
    expect(useScale.getState().scale).toBe(0.8);
    useScale.getState().setPreference("90");
    screenOf(1080);
    window.dispatchEvent(new Event("resize"));
    expect(rootSize()).toBe("14.4px");
    stop();
  });

  it("is applied before the first paint with the same limits (index.html)", () => {
    const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../index.html"), "utf8");
    const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    for (const preference of SCALES) {
      localStorage.setItem(SCALE_STORAGE_KEY, preference);
      for (const height of [0, 720, 800, 801, 960, 961, 1080]) {
        screenOf(height);
        new Function(script)();
        expect(parseFloat(rootSize()), `${preference} at ${height}`).toBeCloseTo(16 * resolveScale(preference, height));
      }
    }
  });
});

describe("px to rem", () => {
  it("turns lengths into rem and keeps hairlines in px", () => {
    expect(pxToRem("16px")).toBe("1rem");
    expect(pxToRem("400 14px/20px var(--font-sans)")).toBe("400 0.875rem/1.25rem var(--font-sans)");
    expect(pxToRem("1px solid var(--line)")).toBe("1px solid var(--line)");
    expect(pxToRem("inset 3px 0 0 var(--accent)")).toBe("inset 3px 0 0 var(--accent)");
    expect(pxToRem("0 8px 24px rgb(15 23 42 / 0.16)")).toBe("0 0.5rem 1.5rem rgb(15 23 42 / 0.16)");
    expect(pxToRem("calc(100vh - 48px)")).toBe("calc(100vh - 3rem)");
    expect(pxToRem("-8px")).toBe("-0.5rem");
    expect(rem(520)).toBe("32.5rem");
  });

  it("leaves names, urls and quoted text as they are", () => {
    for (const value of ["var(--gap-8px)", 'url("a-16px.svg")', "url(a 16px.svg)", '"16px"', "2em", "#a16px0"]) {
      expect(pxToRem(value)).toBe(value);
    }
  });
});
