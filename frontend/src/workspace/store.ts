import { create } from "zustand";

import type { PipelineEntry } from "../api/types";

export type WorkspaceDialog =
  | { kind: "import" }
  | { kind: "remove"; datasetId: string; name: string }
  | { kind: "savePipeline"; datasetId: string }
  /** Apply a project pipeline (``pipeline``) or, without it, a pipeline file chosen in the dialog. */
  | { kind: "applyPipeline"; datasetId: string; pipeline?: PipelineEntry }
  /** Export the dataset's data: its current state (``at`` null) or the state after ``at`` steps. */
  | { kind: "exportData"; datasetId: string; at: number | null }
  /** Choose the rows of its file a dataset works on. */
  | { kind: "sample"; datasetId: string }
  | null;

interface WorkspaceDialogsState {
  dialog: WorkspaceDialog;
  show: (dialog: WorkspaceDialog) => void;
  /** Folder of the last import, reused by the next one (this app session only). */
  importFolder: string | null;
  setImportFolder: (path: string) => void;
  /** Folder last used to export or import a pipeline file (this app session only). */
  pipelineFolder: string | null;
  setPipelineFolder: (path: string) => void;
  /** Folder last used to export data (this app session only). */
  exportFolder: string | null;
  setExportFolder: (path: string) => void;
}

export const useWorkspaceDialogs = create<WorkspaceDialogsState>((set) => ({
  dialog: null,
  show: (dialog) => set({ dialog }),
  importFolder: null,
  setImportFolder: (importFolder) => set({ importFolder }),
  pipelineFolder: null,
  setPipelineFolder: (pipelineFolder) => set({ pipelineFolder }),
  exportFolder: null,
  setExportFolder: (exportFolder) => set({ exportFolder }),
}));
