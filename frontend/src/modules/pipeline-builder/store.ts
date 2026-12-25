/**
 * The workflow being edited. A change shows at once and is sent to the project, one request at a time and in order:
 * each is made on the revision the one before answered, and each is one entry of what can be undone. A change that
 * cannot be sent stays on screen, to try again or discard.
 */
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { create } from "zustand";

import type { Scalar } from "../../api/parameters";
import { linksKey, projectKey } from "../../api/projects";
import type { ProjectState } from "../../api/types";
import {
  fetchWorkflow, putWorkflow, stepWorkflow, useWorkflow, workflowKey, type Workflow, type WorkflowDocument,
} from "../../api/workflows";
import type { Clip } from "./clipboard";
import { NO_ROUNDS, type Rounds } from "./loops";

interface Draft {
  /** The documents not yet in the project, oldest first; the last one is on screen. */
  pending: WorkflowDocument[];
  /** Why the first one could not be saved in the project. */
  error: unknown;
}

interface WorkflowStore {
  /** The workflow open in each project (by its folder). */
  open: Record<string, string>;
  drafts: Record<string, Draft>;
  /** The workflows with an undo or redo under way: nothing can be changed until it answers. */
  stepping: Record<string, boolean>;
  /** What was copied, and how many times it has been pasted. */
  clip: { content: Clip; pastes: number } | null;
  /** The loop whose inside is on screen, in each workflow. */
  inside: Record<string, string | null>;
  /** The round of each loop that was chosen to be looked at, in each workflow. */
  rounds: Record<string, Rounds>;
}

export const useWorkflowStore = create<WorkflowStore>(() => ({
  open: {}, drafts: {}, stepping: {}, clip: null, inside: {}, rounds: {},
}));

export const openWorkflow = (project: string, id: string) =>
  useWorkflowStore.setState((state) => ({ open: { ...state.open, [project]: id } }));

const draftKey = (project: string, id: string) => `${project}|${id}`;

/** Show the inside of a loop, or the workflow it is in. */
export const enterLoop = (project: string, id: string, loop: string | null) =>
  useWorkflowStore.setState((state) => ({ inside: { ...state.inside, [draftKey(project, id)]: loop } }));

/** The round of a loop that is run when it is only one; ``undefined``: the first one, whatever its value is. */
export const chooseRound = (project: string, id: string, loop: string, value: Scalar | undefined) =>
  useWorkflowStore.setState((state) => {
    const { [loop]: _, ...others } = state.rounds[draftKey(project, id)] ?? NO_ROUNDS;
    return { rounds: { ...state.rounds, [draftKey(project, id)]: value === undefined ? others : { ...others, [loop]: value } } };
  });

/** The loop open in a workflow and the round chosen in each one. */
export const usePlaceInside = (project: string, id: string) => ({
  opened: useWorkflowStore((state) => state.inside[draftKey(project, id)] ?? null),
  rounds: useWorkflowStore((state) => state.rounds[draftKey(project, id)] ?? NO_ROUNDS),
});
const draftOf = (key: string): Draft | undefined => useWorkflowStore.getState().drafts[key];

function setDraft(key: string, draft: Draft | null) {
  useWorkflowStore.setState((state) => {
    const drafts = { ...state.drafts };
    if (draft) drafts[key] = draft;
    else delete drafts[key];
    return { drafts };
  });
}

const otherProject = (client: QueryClient, project: string) =>
  client.getQueryData<ProjectState>(projectKey)?.path !== project;

/** What the project answered to a change of a workflow. The datasets made from it can be old now. */
function take(client: QueryClient, project: string, workflow: Workflow, state: ProjectState) {
  client.setQueryData(workflowKey(project, workflow.id), workflow);
  client.setQueryData(projectKey, state);
  void client.invalidateQueries({ queryKey: linksKey });
}

/** The sending under way of each workflow. */
const sending = new Map<string, Promise<void>>();

async function deliver(client: QueryClient, project: string, id: string) {
  const key = draftKey(project, id);
  for (let draft = draftOf(key); draft && !draft.error; draft = draftOf(key)) {
    const sent = draft.pending[0];
    const saved = client.getQueryData<Workflow>(workflowKey(project, id));
    if (!saved) return;
    try {
      const { workflow, ...state } = await putWorkflow(id, sent, saved.revision);
      // another project may have been opened while the request was on its way
      if (otherProject(client, project)) return setDraft(key, null);
      take(client, project, workflow, state);
    } catch (error) {
      const now = draftOf(key);
      if (now) setDraft(key, { ...now, error });
      return;
    }
    // unless it was discarded or replaced meanwhile
    const now = draftOf(key);
    if (now?.pending[0] === sent) {
      setDraft(key, now.pending.length > 1 ? { ...now, pending: now.pending.slice(1) } : null);
    }
  }
}

/** Send what is pending until the project has what is on screen; resolves when it does or cannot. */
function send(client: QueryClient, project: string, id: string): Promise<void> {
  const key = draftKey(project, id);
  let under = sending.get(key);
  if (!under) {
    under = deliver(client, project, id).finally(() => sending.delete(key));
    sending.set(key, under);
  }
  return under;
}

/** The undos and redos asked of each workflow, one after another. */
const stepping = new Map<string, Promise<void>>();

/** Undo or redo, after what is pending; throws why it could not. */
async function takeStep(client: QueryClient, project: string, id: string, way: "undo" | "redo") {
  const key = draftKey(project, id);
  if (draftOf(key)) await send(client, project, id);
  const current = client.getQueryData<Workflow>(workflowKey(project, id));
  // a change that did not get there is dealt with first
  if (draftOf(key) || !current?.history[way]) return;
  try {
    const { workflow, ...state } = await stepWorkflow(id, way, current.revision);
    if (otherProject(client, project)) return;
    take(client, project, workflow, state);
  } catch (error) {
    void client.invalidateQueries({ queryKey: workflowKey(project, id) });
    throw error;
  }
}

/** The open workflow, with the changes not yet in the project, and how to make, undo and retry them. ``around``: what
 *  its nodes take from the project; when it changes, what is known of the workflow is asked again. */
export function useWorkflowEditor(project: string, id: string | null, around: string) {
  const client = useQueryClient();
  const saved = useWorkflow(project, id);
  const key = draftKey(project, id ?? "");
  const draft = useWorkflowStore((state) => state.drafts[key]);
  const busy = useWorkflowStore((state) => Boolean(state.stepping[key]));
  const failed = Boolean(draft?.error);

  // a change that could not be saved is lost by closing the window
  useEffect(() => {
    if (!failed) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [failed]);

  const known = useRef(around);
  useEffect(() => {
    if (known.current === around || id === null) return;
    known.current = around;
    // after what is on its way: an older answer must not take the place of a newer one
    void (sending.get(key) ?? Promise.resolve())
      .then(() => client.invalidateQueries({ queryKey: workflowKey(project, id) }));
  }, [around, client, key, project, id]);

  /** The document on screen, read at the moment of the call (two changes can come before the next render). */
  const read = useCallback(
    () => draftOf(key)?.pending.at(-1) ?? client.getQueryData<Workflow>(workflowKey(project, id ?? ""))?.document,
    [client, key, project, id],
  );

  const edit = useCallback(
    (change: (document: WorkflowDocument) => WorkflowDocument) => {
      const before = read();
      if (!before || id === null || useWorkflowStore.getState().stepping[key]) return;
      const next = change(before);
      if (next === before) return;
      const now = draftOf(key);
      // a new change tries again what had failed: it holds it all
      setDraft(key, { pending: !now || now.error ? [next] : [...now.pending, next], error: null });
      void send(client, project, id);
    },
    [client, key, project, id, read],
  );

  const retry = useCallback(async () => {
    const now = draftOf(key);
    if (!now || id === null) return;
    const pending = now.pending.slice(-1);
    // the project may hold another revision now: the draft goes on top of it
    try {
      await client.fetchQuery({ queryKey: workflowKey(project, id), queryFn: () => fetchWorkflow(id), staleTime: 0 });
    } catch (error) {
      return setDraft(key, { pending, error });
    }
    setDraft(key, { pending, error: null });
    await send(client, project, id);
  }, [client, key, project, id]);

  const discard = useCallback(() => {
    setDraft(key, null);
    void client.invalidateQueries({ queryKey: workflowKey(project, id ?? "") });
  }, [client, key, project, id]);

  /** Undo or redo: each one asked for is taken, after the ones before. */
  const step = useCallback(
    (way: "undo" | "redo"): Promise<void> => {
      if (id === null) return Promise.resolve();
      const mark = (value: boolean) =>
        useWorkflowStore.setState((state) => ({ stepping: { ...state.stepping, [key]: value } }));
      const next = (stepping.get(key) ?? Promise.resolve())
        .catch(() => undefined) // why one failed is said by its own call
        .then(() => takeStep(client, project, id, way));
      stepping.set(key, next);
      mark(true);
      return next.finally(() => {
        if (stepping.get(key) !== next) return;
        stepping.delete(key);
        mark(false);
      });
    },
    [client, key, project, id],
  );

  /** The revision with what is on screen, once the project has it; null when it does not get there. */
  const settle = useCallback(async (): Promise<string | null> => {
    if (id === null) return null;
    await stepping.get(key)?.catch(() => undefined);
    if (draftOf(key)) await send(client, project, id);
    if (draftOf(key)) return null;
    return client.getQueryData<Workflow>(workflowKey(project, id))?.revision ?? null;
  }, [client, key, project, id]);

  const history = saved.data?.history;
  return {
    loading: saved.isLoading,
    loadError: saved.data ? null : saved.error,
    document: draft?.pending.at(-1) ?? saved.data?.document ?? null,
    graph: saved.data?.graph ?? null,
    engines: saved.data?.engines ?? {},
    /** What the project holds, without the changes on their way. */
    saved: saved.data ?? null,
    read,
    edit,
    settle,
    /** Whether something on screen is not in the project yet. */
    unsent: Boolean(draft) || busy,
    saveError: draft?.error ?? null,
    retry,
    discard,
    /** What can be undone and redone now; ``results``: the next one changes what is computed. */
    undo: {
      can: !busy && !failed && (Boolean(draft) || Boolean(history?.undo)),
      results: Boolean(history?.undo_changes_results),
    },
    redo: {
      can: !busy && !draft && Boolean(history?.redo),
      results: Boolean(history?.redo_changes_results),
    },
    step,
  };
}
