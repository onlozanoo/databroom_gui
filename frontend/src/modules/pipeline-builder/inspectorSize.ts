/** The width of the selection panel and whether it is collapsed, remembered on this computer. */
import { create } from "zustand";

export const DEFAULT_INSPECTOR_WIDTH = 260;
export const MIN_INSPECTOR_WIDTH = 220;
export const MAX_INSPECTOR_WIDTH = 480;
export const INSPECTOR_STORAGE_KEY = "databroom.inspector";

const within = (width: number) => Math.min(MAX_INSPECTOR_WIDTH, Math.max(MIN_INSPECTOR_WIDTH, Math.round(width)));

function read(): { width: number; collapsed: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(INSPECTOR_STORAGE_KEY) ?? "{}") as { width?: number; collapsed?: boolean };
    return { width: within(Number(saved.width) || DEFAULT_INSPECTOR_WIDTH), collapsed: saved.collapsed === true };
  } catch {
    return { width: DEFAULT_INSPECTOR_WIDTH, collapsed: false };
  }
}

interface InspectorState {
  width: number;
  collapsed: boolean;
  set: (change: { width?: number; collapsed?: boolean }) => void;
}

export const useInspector = create<InspectorState>((set, get) => ({
  ...read(),
  set: (change) => {
    const next = { width: within(change.width ?? get().width), collapsed: change.collapsed ?? get().collapsed };
    localStorage.setItem(INSPECTOR_STORAGE_KEY, JSON.stringify(next));
    set(next);
  },
}));
