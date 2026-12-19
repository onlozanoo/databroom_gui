import { create } from "zustand";

import type { CodeLanguageId } from "../api/types";

/**
 * Shared code service (GUI-040-003): the state of the Code module's editor. It lives outside the modules so
 * the shell's Scripts section can use it without importing a module.
 */

/** Id of the Code module (/m/code): the scripts open only there. */
export const CODE_MODULE_ID = "code";

export const CODE_LANGUAGE_KEY = "databroom.codeLanguage";
export const CODE_PREVIEW_KEY = "databroom.codePreview";
/** Below this window width the preview column starts folded (it folds first on narrow screens). */
export const CODE_PREVIEW_MIN_WIDTH = 1366;
const LANGUAGES: CodeLanguageId[] = ["broom", "pandas", "polars", "r", "tsql"];

export const RUN_TIMEOUT_KEY = "databroom.runTimeout";
/** Time limits a script run can have, in seconds (a preference; 10 minutes by default). */
export const RUN_TIMEOUTS = [60, 300, 600, 1800, 3600, 14400];
export const DEFAULT_RUN_TIMEOUT = 600;

function initialTimeout(): number {
  const saved = Number(localStorage.getItem(RUN_TIMEOUT_KEY));
  return RUN_TIMEOUTS.includes(saved) ? saved : DEFAULT_RUN_TIMEOUT;
}

function initialLanguage(): CodeLanguageId {
  const saved = localStorage.getItem(CODE_LANGUAGE_KEY) as CodeLanguageId | null;
  return saved && LANGUAGES.includes(saved) ? saved : "broom";
}

function initialPreview(): boolean {
  const saved = localStorage.getItem(CODE_PREVIEW_KEY);
  if (saved === "open" || saved === "closed") return saved === "open";
  return window.innerWidth >= CODE_PREVIEW_MIN_WIDTH;
}

/** Generated code edited by hand: ``base`` is the generated text it started from. */
export interface CodeDraft {
  code: string;
  base: string;
}

/** A script of the project open in a tab; ``saved`` is the text of its file. */
export interface OpenScript {
  id: string;
  name: string;
  path: string;
  language: CodeLanguageId;
  code: string;
  saved: string;
}

/** The editor tab shown: the generated code of the active dataset, or an open script. */
export type CodeTabId = "generated" | `script:${string}`;

export const scriptTab = (scriptId: string): CodeTabId => `script:${scriptId}`;
export const draftKey = (datasetId: string, language: CodeLanguageId) => `${datasetId}:${language}`;
/** Key of a pipeline's code applied to a dataset, in place of a dataset id (drafts, chosen step). */
export const pipelineKey = (pipelineId: string, datasetId: string) => `pipeline:${pipelineId}@${datasetId}`;

interface CodeWorkspaceState {
  /** Language of the generated code (remembered on this computer). */
  language: CodeLanguageId;
  setLanguage: (language: CodeLanguageId) => void;
  /** Edited generated code per dataset and language (this app session only; never synced back to the steps). */
  drafts: Record<string, CodeDraft>;
  setDraft: (key: string, draft: CodeDraft) => void;
  discardDraft: (key: string) => void;
  /** State shown per dataset (or pipeline applied to a dataset, :func:`pipelineKey`): the steps included
   *  (``null`` = the current state / the whole pipeline). The Code module's own. */
  at: Record<string, number | null>;
  setAt: (datasetId: string, at: number | null) => void;
  /** Source of the generated code: ``null`` = the active dataset's steps, or a project pipeline's id. */
  codeSource: string | null;
  setCodeSource: (pipelineId: string | null) => void;
  /** The dataset whose source file each pipeline is applied to (the active one until another is chosen). */
  pipelineDataset: Record<string, string>;
  setPipelineDataset: (pipelineId: string, datasetId: string) => void;
  /** Open scripts, in tab order. */
  scripts: OpenScript[];
  active: CodeTabId;
  activate: (tab: CodeTabId) => void;
  /** Open a script in a tab (or show its tab again with the text read now when it has no unsaved edits). */
  openScript: (script: OpenScript) => void;
  editScript: (scriptId: string, code: string) => void;
  /** After saving: the file now holds ``code``. */
  scriptSaved: (scriptId: string, code: string) => void;
  closeScript: (scriptId: string) => void;
  /** Preview column of the Code module (remembered on this computer). */
  previewOpen: boolean;
  setPreviewOpen: (open: boolean) => void;
  /** Folder last used to export a script (this app session only). */
  scriptFolder: string | null;
  setScriptFolder: (path: string) => void;
  /** Time limit of a script run in seconds (remembered on this computer). */
  runTimeout: number;
  setRunTimeout: (seconds: number) => void;
  /** The run shown in the console of the Code module, and whether the console is open. */
  consoleRun: string | null;
  consoleOpen: boolean;
  showRun: (runId: string) => void;
  setConsoleOpen: (open: boolean) => void;
}

const updateScript = (scripts: OpenScript[], scriptId: string, change: Partial<OpenScript>) =>
  scripts.map((script) => (script.id === scriptId ? { ...script, ...change } : script));

export const useCodeWorkspace = create<CodeWorkspaceState>((set) => ({
  language: initialLanguage(),
  setLanguage: (language) => {
    localStorage.setItem(CODE_LANGUAGE_KEY, language);
    set({ language });
  },
  drafts: {},
  setDraft: (key, draft) => set((state) => ({ drafts: { ...state.drafts, [key]: draft } })),
  discardDraft: (key) =>
    set((state) => {
      const drafts = { ...state.drafts };
      delete drafts[key];
      return { drafts };
    }),
  at: {},
  setAt: (datasetId, at) => set((state) => ({ at: { ...state.at, [datasetId]: at } })),
  codeSource: null,
  setCodeSource: (codeSource) => set({ codeSource }),
  pipelineDataset: {},
  setPipelineDataset: (pipelineId, datasetId) =>
    set((state) => ({ pipelineDataset: { ...state.pipelineDataset, [pipelineId]: datasetId } })),
  scripts: [],
  active: "generated",
  activate: (active) => set({ active }),
  openScript: (script) =>
    set((state) => {
      const open = state.scripts.find((item) => item.id === script.id);
      const keep = open && open.code !== open.saved; // unsaved edits are never replaced by the file
      const scripts = open ? (keep ? state.scripts : updateScript(state.scripts, script.id, script)) : [...state.scripts, script];
      return { scripts, active: scriptTab(script.id) };
    }),
  editScript: (scriptId, code) => set((state) => ({ scripts: updateScript(state.scripts, scriptId, { code }) })),
  scriptSaved: (scriptId, code) =>
    set((state) => ({ scripts: updateScript(state.scripts, scriptId, { code, saved: code }) })),
  closeScript: (scriptId) =>
    set((state) => {
      const index = state.scripts.findIndex((item) => item.id === scriptId);
      if (index < 0) return {};
      const scripts = state.scripts.filter((item) => item.id !== scriptId);
      if (state.active !== scriptTab(scriptId)) return { scripts };
      const next = scripts[Math.min(index, scripts.length - 1)];
      return { scripts, active: next ? scriptTab(next.id) : "generated" };
    }),
  previewOpen: initialPreview(),
  setPreviewOpen: (previewOpen) => {
    localStorage.setItem(CODE_PREVIEW_KEY, previewOpen ? "open" : "closed");
    set({ previewOpen });
  },
  scriptFolder: null,
  setScriptFolder: (scriptFolder) => set({ scriptFolder }),
  runTimeout: initialTimeout(),
  setRunTimeout: (runTimeout) => {
    localStorage.setItem(RUN_TIMEOUT_KEY, String(runTimeout));
    set({ runTimeout });
  },
  consoleRun: null,
  consoleOpen: false,
  showRun: (consoleRun) => set({ consoleRun, consoleOpen: true }),
  setConsoleOpen: (consoleOpen) => set({ consoleOpen }),
}));
