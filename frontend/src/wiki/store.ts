/** The guide beside a module: whether it is open, where and how wide, remembered on this computer. */
import { create } from "zustand";

import { INDEX, type Place } from "./pages";

export const DEFAULT_GUIDE_WIDTH = 340;
export const MIN_GUIDE_WIDTH = 260;
export const MAX_GUIDE_WIDTH = 640;
export const GUIDE_STORAGE_KEY = "databroom.guide";

const within = (width: number) => Math.min(MAX_GUIDE_WIDTH, Math.max(MIN_GUIDE_WIDTH, Math.round(width)));

interface Kept {
  width: number;
  /** By module. */
  open: Record<string, boolean>;
  pages: Record<string, string>;
}

function read(): Kept {
  try {
    const saved = JSON.parse(localStorage.getItem(GUIDE_STORAGE_KEY) ?? "{}") as Partial<Kept>;
    return { width: within(Number(saved.width) || DEFAULT_GUIDE_WIDTH), open: { ...saved.open }, pages: { ...saved.pages } };
  } catch {
    return { width: DEFAULT_GUIDE_WIDTH, open: {}, pages: {} };
  }
}

interface GuideState extends Kept {
  /** The part of the page that was asked for last, and how many times one was: the same one can be asked for again. */
  anchor?: string;
  visit: number;
  /** Open the guide of a module, where it was or at a place of it. */
  show: (module: string, place?: Place) => void;
  hide: (module: string) => void;
  setWidth: (width: number) => void;
}

export const useGuide = create<GuideState>((set, get) => {
  const keep = (change: Partial<Kept>) => {
    set(change);
    const { width, open, pages } = get();
    localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ width, open, pages }));
  };
  return {
    ...read(),
    visit: 0,
    show: (module, place) => {
      const { open, pages, visit } = get();
      set({ anchor: place?.anchor, visit: visit + 1 });
      keep({ open: { ...open, [module]: true }, pages: { ...pages, [module]: place?.page ?? pages[module] ?? INDEX } });
    },
    hide: (module) => keep({ open: { ...get().open, [module]: false } }),
    setWidth: (width) => keep({ width: within(width) }),
  };
});
