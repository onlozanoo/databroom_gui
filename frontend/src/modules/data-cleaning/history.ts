import { create } from "zustand";

import type { DatasetEntry } from "../../api/types";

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

interface StepEditorState {
  /** The step whose parameters are being edited in its operation modal. */
  editing: { datasetId: string; stepId: string } | null;
  edit: (datasetId: string, stepId: string) => void;
  close: () => void;
}

/** Opens a step's modal from the steps panel; the Data Cleaning module shows it. */
export const useStepEditor = create<StepEditorState>((set) => ({
  editing: null,
  edit: (datasetId, stepId) => set({ editing: { datasetId, stepId } }),
  close: () => set({ editing: null }),
}));

interface BranchDialogState {
  /** A new dataset from the state after ``at`` steps of a dataset is being named. */
  branching: { datasetId: string; at: number } | null;
  open: (datasetId: string, at: number) => void;
  close: () => void;
}

/** Opens "New dataset from here" from the steps panel or the viewing banner; the module shows it. */
export const useBranchDialog = create<BranchDialogState>((set) => ({
  branching: null,
  open: (datasetId, at) => set({ branching: { datasetId, at } }),
  close: () => set({ branching: null }),
}));
