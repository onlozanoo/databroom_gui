import { create } from "zustand";

import type { EngineChoice, OwnKind, OwnScope, PipelineEntry } from "../api/types";

export const ENGINE_KEY = "databroom.engine";
export const ENGINES: EngineChoice[] = ["auto", "pandas", "polars"];

function initialEngine(): EngineChoice {
  const saved = localStorage.getItem(ENGINE_KEY) as EngineChoice | null;
  return saved && ENGINES.includes(saved) ? saved : "auto";
}

/** Changes to the user's operations that replace or delete code: they are confirmed first. */
export type OwnAction = "replaceInLibrary" | "bringFromLibrary" | "deleteFromLibrary";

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
  /** Read a dataset's source in another way: options, rows and engine. */
  | { kind: "readOptions"; datasetId: string }
  /** Copy a file with a function or a macro to the project or the library. */
  | { kind: "importFunction" }
  /** Choose which steps take the current version of an operation of the project. */
  | { kind: "updateSteps"; name: string }
  | { kind: "ownConfirm"; action: OwnAction; type: OwnKind; name: string }
  /** Save steps of a dataset as one operation, or change one of the saved macros. */
  | { kind: "createMacro"; datasetId: string }
  | { kind: "editMacro"; scope: OwnScope; name: string }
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
  /** Folder last used to import a function (this app session only). */
  functionFolder: string | null;
  setFunctionFolder: (path: string) => void;
  /** Engine offered first when importing a file (a preference, Home > Settings). */
  defaultEngine: EngineChoice;
  setDefaultEngine: (engine: EngineChoice) => void;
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
  functionFolder: null,
  setFunctionFolder: (functionFolder) => set({ functionFolder }),
  defaultEngine: initialEngine(),
  setDefaultEngine: (defaultEngine) => {
    localStorage.setItem(ENGINE_KEY, defaultEngine);
    set({ defaultEngine });
  },
}));
