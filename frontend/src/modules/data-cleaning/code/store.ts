import { create } from "zustand";

import type { CodeLanguageId } from "../../../api/types";

export const CODE_PANEL_KEY = "databroom.codePanel";
export const CODE_LANGUAGE_KEY = "databroom.codeLanguage";
/** Below this window width the code panel starts folded (DESIGN_GUIDE section 6: it folds first). */
export const CODE_PANEL_MIN_WIDTH = 1366;
const LANGUAGES: CodeLanguageId[] = ["broom", "pandas", "polars", "r", "tsql"];

function initialPanel(): boolean {
  const saved = localStorage.getItem(CODE_PANEL_KEY);
  if (saved === "open" || saved === "closed") return saved === "open";
  return window.innerWidth >= CODE_PANEL_MIN_WIDTH;
}

function initialLanguage(): CodeLanguageId {
  const saved = localStorage.getItem(CODE_LANGUAGE_KEY) as CodeLanguageId | null;
  return saved && LANGUAGES.includes(saved) ? saved : "broom";
}

/** Generated code edited by hand: ``base`` is the generated text it started from. */
export interface CodeDraft {
  code: string;
  base: string;
}

/** A script of the project open in the Code tab; ``saved`` is the text of its file. */
export interface OpenScript {
  id: string;
  name: string;
  path: string;
  language: CodeLanguageId;
  code: string;
  saved: string;
}

export type CleaningTab = "data" | "code";

export const draftKey = (datasetId: string, language: CodeLanguageId) => `${datasetId}:${language}`;

interface CodeViewState {
  tab: CleaningTab;
  setTab: (tab: CleaningTab) => void;
  /** Code panel beside the table (remembered on this computer). */
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  /** Language of the generated code (remembered on this computer). */
  language: CodeLanguageId;
  setLanguage: (language: CodeLanguageId) => void;
  /** Edited generated code per dataset and language (this app session only; never synced back to the steps). */
  drafts: Record<string, CodeDraft>;
  setDraft: (key: string, draft: CodeDraft) => void;
  discardDraft: (key: string) => void;
  script: OpenScript | null;
  openScript: (script: OpenScript) => void;
  editScript: (code: string) => void;
  /** After saving: the file now holds ``code``. */
  scriptSaved: (code: string) => void;
  closeScript: () => void;
  /** Folder last used to export a script (this app session only). */
  scriptFolder: string | null;
  setScriptFolder: (path: string) => void;
}

export const useCodeView = create<CodeViewState>((set) => ({
  tab: "data",
  setTab: (tab) => set({ tab }),
  panelOpen: initialPanel(),
  setPanelOpen: (panelOpen) => {
    localStorage.setItem(CODE_PANEL_KEY, panelOpen ? "open" : "closed");
    set({ panelOpen });
  },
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
  script: null,
  openScript: (script) => set({ script, tab: "code" }),
  editScript: (code) => set((state) => (state.script ? { script: { ...state.script, code } } : {})),
  scriptSaved: (code) => set((state) => (state.script ? { script: { ...state.script, code, saved: code } } : {})),
  closeScript: () => set({ script: null }),
  scriptFolder: null,
  setScriptFolder: (scriptFolder) => set({ scriptFolder }),
}));
