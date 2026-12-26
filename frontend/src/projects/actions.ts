import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { create } from "zustand";

import { projectKey, useOpenProject, useQuickSession, useSaveProject } from "../api/projects";
import { ApiError } from "../api/client";
import type { ProjectState, RecoverableProject } from "../api/types";
import { unsavedScripts, useCodeWorkspace } from "../code/store";
import { DEFAULT_MODULE_ID, findModule } from "../modules/registry";

/** Continuation after the unsaved-changes dialog: discard=true when the user discarded them. */
export type Proceed = (discard: boolean) => void | Promise<void>;

/** A project to open has unsaved changes from before the app closed: the user decides about them. */
export interface RecoveryQuestion {
  path: string;
  discard: boolean;
  name: string;
  savedAt: string | null;
  outdated: boolean;
  readable: boolean;
}

export type ProjectDialog =
  | { kind: "new"; discard: boolean }
  | { kind: "open"; discard: boolean }
  | { kind: "saveAs" }
  | { kind: "rename" }
  /** The project in one file: to send it, or to make a new one of it. */
  | { kind: "exportBundle" }
  | { kind: "importBundle"; discard: boolean }
  | { kind: "unsaved"; proceed: Proceed }
  | { kind: "recover"; question: RecoveryQuestion }
  | { kind: "discardRecovery"; item: RecoverableProject }
  /** After a project is opened, created or continued: choose the module to open (GUI-040-003). */
  | { kind: "modules" };

interface DialogStore {
  dialog: ProjectDialog | null;
  /** Error of an action that has no dialog of its own (quick session, opening a recent project). */
  error: unknown;
  show: (dialog: ProjectDialog | null) => void;
  setError: (error: unknown) => void;
}

export const useProjectDialogs = create<DialogStore>((set) => ({
  dialog: null,
  error: null,
  show: (dialog) => set({ dialog }),
  setError: (error) => set({ error }),
}));

/** The module last used with the project (the module picker preselects it), or the default one. */
export function lastModuleId(state: ProjectState | null | undefined): string {
  return findModule(state?.manifest.ui?.active_module ?? undefined)?.id ?? DEFAULT_MODULE_ID;
}

/** The dialog that answers a ``recovery_pending`` error of opening ``path``; null for any other error. */
export function recoveryDialog(error: unknown, path: string, discard: boolean): ProjectDialog | null {
  if (!(error instanceof ApiError) || error.code !== "recovery_pending") return null;
  const { name, saved_at: savedAt, outdated, readable } = error.details ?? {};
  return {
    kind: "recover",
    question: {
      path, discard, name: String(name ?? path), savedAt: typeof savedAt === "string" ? savedAt : null,
      outdated: outdated === true, readable: readable !== false,
    },
  };
}

/** Entry points for project actions, with the unsaved-changes guard. */
export function useProjectActions() {
  const queryClient = useQueryClient();
  const { show, setError } = useProjectDialogs();
  const quick = useQuickSession();
  const open = useOpenProject();
  const save = useSaveProject();

  const guarded = useCallback(
    (proceed: Proceed) => {
      setError(null);
      const current = queryClient.getQueryData<ProjectState | null>(projectKey);
      // the scripts of a project close when another one opens: their unsaved text is asked about too
      if (current?.dirty || unsavedScripts(useCodeWorkspace.getState()).length) show({ kind: "unsaved", proceed });
      else void proceed(false);
    },
    [queryClient, show, setError],
  );

  // entering a project never jumps into a module: the user chooses one in the module picker
  const enter = useCallback((_state: ProjectState) => show({ kind: "modules" }), [show]);

  return {
    /** Do something that leaves the open project, once the user has decided about what is not saved. */
    guarded,
    newProject: () => guarded((discard) => show({ kind: "new", discard })),
    openProject: () => guarded((discard) => show({ kind: "open", discard })),
    importProject: () => guarded((discard) => show({ kind: "importBundle", discard })),
    exportProject: () => show({ kind: "exportBundle" }),
    quickSession: () =>
      guarded(async (discard) => {
        try {
          enter(await quick.mutateAsync({ discard }));
        } catch (error) {
          setError(error);
        }
      }),
    openRecent: (path: string) =>
      guarded(async (discard) => {
        try {
          enter(await open.mutateAsync({ path, discard }));
        } catch (error) {
          const ask = recoveryDialog(error, path, discard);
          if (ask) show(ask);
          else setError(error);
        }
      }),
    /** Open a project or quick session with the changes that were not saved before the app closed. */
    recover: (path: string) =>
      guarded(async (discard) => {
        try {
          enter(await open.mutateAsync({ path, discard, recover: true }));
        } catch (error) {
          setError(error);
        }
      }),
    /** Save, or "save as project" for a quick session. */
    save: async () => {
      const current = queryClient.getQueryData<ProjectState | null>(projectKey);
      if (!current) return;
      if (current.temporary) {
        show({ kind: "saveAs" });
        return;
      }
      try {
        await save.mutateAsync();
      } catch (error) {
        setError(error);
      }
    },
    rename: () => show({ kind: "rename" }),
    enter,
    saving: save.isPending,
  };
}
