import { create } from "zustand";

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

interface CommentDialogState {
  /** The step whose description is being written. */
  describing: { datasetId: string; stepId: string } | null;
  describe: (datasetId: string, stepId: string) => void;
  close: () => void;
}

/** Opens the description of a step from the steps panel; the module shows it. */
export const useCommentDialog = create<CommentDialogState>((set) => ({
  describing: null,
  describe: (datasetId, stepId) => set({ describing: { datasetId, stepId } }),
  close: () => set({ describing: null }),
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
