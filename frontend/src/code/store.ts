import { create } from "zustand";

import { setFunctionLimit } from "../api/client";
import type { CodeLanguageId, EditorBackup, OwnScope } from "../api/types";
import type { CodePart } from "../api/workflowCode";
import type { FormValues } from "../operations/form";
import { useScale } from "../theme/scale";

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
  return window.innerWidth / useScale.getState().scale >= CODE_PREVIEW_MIN_WIDTH;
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

/** Where a function of the user is: its place, its name there and, in a project, the id of the project. */
export interface FunctionIdentity {
  /** Null: it is new and has not been saved yet. */
  scope: OwnScope | null;
  name: string | null;
  project: string | null;
}

export interface NewFunction extends FunctionIdentity {
  code: string;
  /** The text of its file. */
  saved: string;
  /** SHA-256 of the version it was opened from (null: it is new). */
  base: string | null;
}

/** A function of the user open in a tab. */
export interface OpenFunction extends NewFunction {
  id: string;
  /** What was typed in its fields to try it. */
  values: FormValues;
}

export const sameFunction = (a: FunctionIdentity, b: FunctionIdentity) =>
  a.scope !== null && a.scope === b.scope && a.name === b.name && a.project === b.project;

/** The editor tab shown: the generated code of the active dataset, an open script or a function of the user. */
export type CodeTabId = "generated" | `script:${string}` | `function:${string}`;

export const scriptTab = (scriptId: string): CodeTabId => `script:${scriptId}`;
export const functionTab = (id: string): CodeTabId => `function:${id}`;
export const draftKey = (datasetId: string, language: CodeLanguageId) => `${datasetId}:${language}`;
/** Key of a pipeline's code applied to a dataset, in place of a dataset id (drafts, chosen step). */
export const pipelineKey = (pipelineId: string, datasetId: string) => `pipeline:${pipelineId}@${datasetId}`;
/** Key of the drafts of a workflow's code, or of that of a part of it. */
export const workflowDraftKey = (workflowId: string, { scope, targets }: CodePart) =>
  `workflow:${workflowId}@${scope}${targets.length ? `:${[...targets].sort().join(",")}` : ""}`;

/** The workflow whose code the Code module shows, and which part of it. */
export interface WorkflowChoice {
  id: string;
  part: CodePart;
}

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
  /** Or the code of a workflow, whatever ``codeSource`` is. */
  codeWorkflow: WorkflowChoice | null;
  /** Show the code of a workflow, or of a part of it. */
  showWorkflow: (choice: WorkflowChoice) => void;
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
  /** Open functions of the user, in tab order (after the scripts). */
  functions: OpenFunction[];
  /** Open a function in a tab, or show its tab (with the text read now when it has no unsaved edits). */
  openFunction: (fn: NewFunction) => void;
  editFunction: (id: string, code: string) => void;
  setFunctionValues: (id: string, values: FormValues) => void;
  /** After saving: ``code`` is in a file, as the version ``base``. Another tab of that file closes. */
  functionSaved: (id: string, file: FunctionIdentity & { code: string; base: string | null }) => void;
  closeFunction: (id: string) => void;
  /** Preview column of the Code module (remembered on this computer). */
  previewOpen: boolean;
  setPreviewOpen: (open: boolean) => void;
  /** Folder last used to export a script (this app session only). */
  scriptFolder: string | null;
  setScriptFolder: (path: string) => void;
  /** Time limit of a script or of a function of the user, in seconds (remembered on this computer). */
  runTimeout: number;
  setRunTimeout: (seconds: number) => void;
  /** The run shown in the console of the Code module, and whether the console is open. */
  consoleRun: string | null;
  consoleOpen: boolean;
  showRun: (runId: string) => void;
  setConsoleOpen: (open: boolean) => void;
  /** Another project was opened: the scripts and drafts of the previous one close (functions of a project are only
   *  shown in it), and the unsaved text recovered with this one (``editor``) opens. Without ``reset`` (the page was
   *  loaded again) what is open stays and only what is not open yet is added. */
  switchProject: (editor: EditorBackup | undefined, reset?: boolean) => void;
}

/** What the editor has unsaved, for the recovery copy of the project ``project`` (its id). */
export function editorBackup(state: CodeWorkspaceState, project: string | null): EditorBackup {
  return {
    scripts: state.scripts.filter((script) => script.code !== script.saved)
      .map(({ id, name, path, language, code, saved }) => ({ id, name, path, language, code, saved })),
    functions: state.functions.filter((fn) => fn.code !== fn.saved && (fn.project === null || fn.project === project))
      .map(({ scope, name, project: owner, code, saved, base }) => ({ scope, name, project: owner, code, saved, base })),
    drafts: Object.fromEntries(Object.entries(state.drafts).filter(([, draft]) => draft.code !== draft.base)),
  };
}

/** Names of the open scripts with unsaved text: they close when another project is opened. */
export const unsavedScripts = (state: Pick<CodeWorkspaceState, "scripts">) =>
  state.scripts.filter((script) => script.code !== script.saved).map((script) => script.name);

const updateScript = (scripts: OpenScript[], scriptId: string, change: Partial<OpenScript>) =>
  scripts.map((script) => (script.id === scriptId ? { ...script, ...change } : script));

const updateFunction = (functions: OpenFunction[], id: string, change: Partial<OpenFunction>) =>
  functions.map((item) => (item.id === id ? { ...item, ...change } : item));

let nextFunction = 1;
setFunctionLimit(initialTimeout());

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
  setCodeSource: (codeSource) => set({ codeSource, codeWorkflow: null }),
  codeWorkflow: null,
  showWorkflow: (codeWorkflow) => set({ codeWorkflow, active: "generated" }),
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
  functions: [],
  openFunction: (fn) =>
    set((state) => {
      const open = state.functions.find((item) => sameFunction(item, fn));
      if (!open) {
        const id = `f${nextFunction++}`;
        return { functions: [...state.functions, { ...fn, id, values: {} }], active: functionTab(id) };
      }
      const keep = open.code !== open.saved; // unsaved edits are never replaced by the file
      return { functions: keep ? state.functions : updateFunction(state.functions, open.id, fn), active: functionTab(open.id) };
    }),
  editFunction: (id, code) => set((state) => ({ functions: updateFunction(state.functions, id, { code }) })),
  setFunctionValues: (id, values) => set((state) => ({ functions: updateFunction(state.functions, id, { values }) })),
  functionSaved: (id, { code, ...file }) =>
    set((state) => ({
      functions: updateFunction(
        state.functions.filter((item) => item.id === id || !sameFunction(item, file)), id, { ...file, saved: code },
      ),
    })),
  closeFunction: (id) =>
    set((state) => {
      const index = state.functions.findIndex((item) => item.id === id);
      if (index < 0) return {};
      const functions = state.functions.filter((item) => item.id !== id);
      if (state.active !== functionTab(id)) return { functions };
      const next = functions[Math.min(index, functions.length - 1)];
      return { functions, active: next ? functionTab(next.id) : "generated" };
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
    setFunctionLimit(runTimeout);
    set({ runTimeout });
  },
  consoleRun: null,
  consoleOpen: false,
  showRun: (consoleRun) => set({ consoleRun, consoleOpen: true }),
  setConsoleOpen: (consoleOpen) => set({ consoleOpen }),
  switchProject: (editor, reset = true) =>
    set((state) => {
      const kept = reset ? [] : state.scripts;
      const scripts: OpenScript[] = [
        ...kept, ...(editor?.scripts ?? []).filter((script) => !kept.some((item) => item.id === script.id)),
      ];
      const functions = [...state.functions];
      for (const fn of editor?.functions ?? []) {
        const open = functions.find((item) => sameFunction(item, fn) || (fn.scope === null && item.scope === null && item.code === fn.code));
        if (!open) functions.push({ ...fn, id: `f${nextFunction++}`, values: {} });
      }
      if (!reset) return { scripts, functions, drafts: { ...(editor?.drafts ?? {}), ...state.drafts } };
      const keeps = state.active === "generated" || (state.active.startsWith("function:")
        && functions.some((fn) => functionTab(fn.id) === state.active));
      return {
        scripts, functions, drafts: { ...(editor?.drafts ?? {}) }, at: {}, codeSource: null, codeWorkflow: null, pipelineDataset: {},
        active: keeps ? state.active : "generated",
      };
    }),
}));
