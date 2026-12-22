import { create } from "zustand";

/** "auto" follows the height of the screen; the others are fixed percentages. */
export const SCALES = ["auto", "100", "90", "80"] as const;
export type ScalePreference = (typeof SCALES)[number];

export const SCALE_STORAGE_KEY = "databroom.scale";
/** Root font size at 100 %: the px of the stylesheets are compiled to rem over it (pxToRem.ts). */
const ROOT_PX = 16;

function isScale(value: string | null): value is ScalePreference {
  return SCALES.includes(value as ScalePreference);
}

function readPreference(): ScalePreference {
  const saved = localStorage.getItem(SCALE_STORAGE_KEY);
  return isScale(saved) ? saved : "auto";
}

/**
 * The size of the interface, 1 = as designed on a 1080 px high screen. ``auto`` looks at the screen and not at the
 * window, so resizing the window or zooming in the browser never changes it. index.html repeats these limits to apply
 * the size before the first paint.
 */
export function resolveScale(preference: ScalePreference, screenHeight: number): number {
  if (preference !== "auto") return Number(preference) / 100;
  if (screenHeight <= 0) return 1; // not known
  if (screenHeight <= 800) return 0.8;
  if (screenHeight <= 960) return 0.9;
  return 1;
}

interface ScaleState {
  preference: ScalePreference;
  /** The size in use. */
  scale: number;
  setPreference: (preference: ScalePreference) => void;
}

function apply(preference: ScalePreference): number {
  const scale = resolveScale(preference, window.screen.height);
  document.documentElement.style.fontSize = `${ROOT_PX * scale}px`;
  return scale;
}

export const useScale = create<ScaleState>((set) => ({
  preference: readPreference(),
  scale: resolveScale(readPreference(), window.screen.height),
  setPreference: (preference) => {
    localStorage.setItem(SCALE_STORAGE_KEY, preference);
    set({ preference, scale: apply(preference) });
  },
}));

/** Applies the saved size and, while it is automatic, follows the screen the window is moved to. */
export function initScale(): () => void {
  const update = () => {
    const { preference, scale } = useScale.getState();
    const next = apply(preference);
    if (next !== scale) useScale.setState({ scale: next });
  };
  update();
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}

/** A length of the design, in px at 100 %, as CSS that follows the size of the interface. */
export function rem(px: number): string {
  return `${px / ROOT_PX}rem`;
}
