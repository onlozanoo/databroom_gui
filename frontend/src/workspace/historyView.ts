import { create } from "zustand";

import type { DatasetEntry } from "../api/types";

/** Which state of a dataset the workspace shows: the current one, or an earlier one picked in the history
 *  (read-only). Shared by the modules and the shell (status bar, side panel). */
interface HistoryViewState {
  /** An earlier state being viewed: the dataset and how many of its steps it includes (0 = the source). */
  view: { datasetId: string; at: number } | null;
  show: (dataset: DatasetEntry, at: number) => void;
  backToEnd: () => void;
}

export const useHistoryView = create<HistoryViewState>((set) => ({
  view: null,
  show: (dataset, at) => set({ view: at >= dataset.steps.length ? null : { datasetId: dataset.id, at } }),
  backToEnd: () => set({ view: null }),
}));

/**
 * Steps included in the state shown for ``dataset``: a number when an earlier state is being viewed
 * (read-only), null for the current state (the end of the history).
 */
export function useViewedStep(dataset: DatasetEntry | null | undefined): number | null {
  const view = useHistoryView((state) => state.view);
  if (!dataset || !view || view.datasetId !== dataset.id || view.at >= dataset.steps.length) return null;
  return view.at;
}
