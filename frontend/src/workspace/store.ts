import { create } from "zustand";

export type WorkspaceDialog = { kind: "import" } | { kind: "remove"; datasetId: string; name: string } | null;

interface WorkspaceDialogsState {
  dialog: WorkspaceDialog;
  show: (dialog: WorkspaceDialog) => void;
  /** Folder of the last import, reused by the next one (this app session only). */
  importFolder: string | null;
  setImportFolder: (path: string) => void;
}

export const useWorkspaceDialogs = create<WorkspaceDialogsState>((set) => ({
  dialog: null,
  show: (dialog) => set({ dialog }),
  importFolder: null,
  setImportFolder: (importFolder) => set({ importFolder }),
}));
