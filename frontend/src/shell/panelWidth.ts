import { create } from "zustand";

/** Widths of the workspace panel, in px at 100 % (they follow the size of the interface). */
export const DEFAULT_PANEL_WIDTH = 240;
export const MIN_PANEL_WIDTH = 200;
export const MAX_PANEL_WIDTH = 560;
/** Most of the window it can take; AppShell.module.css repeats it for a window made smaller afterwards. */
const MAX_SHARE = 0.45;

export const SIDE_PANEL_STORAGE_KEY = "databroom.sidePanelWidth";

/** The widest the panel can be in this window. */
export function maxPanelWidth(scale: number): number {
  return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, Math.floor((window.innerWidth * MAX_SHARE) / scale)));
}

export function clampPanelWidth(width: number, scale: number): number {
  return Math.round(Math.min(maxPanelWidth(scale), Math.max(MIN_PANEL_WIDTH, width)));
}

function readWidth(): number {
  const saved = Number(localStorage.getItem(SIDE_PANEL_STORAGE_KEY));
  return saved >= MIN_PANEL_WIDTH && saved <= MAX_PANEL_WIDTH ? saved : DEFAULT_PANEL_WIDTH;
}

interface SidePanelState {
  width: number;
  setWidth: (width: number) => void;
}

/** The width the user gave the workspace panel: the same in every module, remembered on this computer. */
export const useSidePanel = create<SidePanelState>((set) => ({
  width: readWidth(),
  setWidth: (width) => {
    localStorage.setItem(SIDE_PANEL_STORAGE_KEY, String(width));
    set({ width });
  },
}));
