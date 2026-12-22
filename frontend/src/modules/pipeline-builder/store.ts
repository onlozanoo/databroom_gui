/**
 * The workflow being edited. A change shows at once as a draft and is sent to the project, one request at a time:
 * each is made on the revision the one before answered. A change that cannot be sent stays as a draft, to try again
 * or discard.
 */
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { create } from "zustand";

import { projectKey } from "../../api/projects";
import type { ProjectState } from "../../api/types";
import {
  fetchWorkflow, putWorkflow, useWorkflow, workflowKey, type Workflow, type WorkflowDocument,
} from "../../api/workflows";

interface Draft {
  document: WorkflowDocument;
  /** Why it could not be saved in the project. */
  error: unknown;
  sending: boolean;
}

interface WorkflowStore {
  /** The workflow open in each project (by its folder). */
  open: Record<string, string>;
  drafts: Record<string, Draft>;
}

export const useWorkflowStore = create<WorkflowStore>(() => ({ open: {}, drafts: {} }));

export const openWorkflow = (project: string, id: string) =>
  useWorkflowStore.setState((state) => ({ open: { ...state.open, [project]: id } }));

const draftKey = (project: string, id: string) => `${project}|${id}`;

function setDraft(key: string, draft: Draft | null) {
  useWorkflowStore.setState((state) => {
    const drafts = { ...state.drafts };
    if (draft) drafts[key] = draft;
    else delete drafts[key];
    return { drafts };
  });
}

/** Send the draft until the project has what is on screen. */
async function send(client: QueryClient, project: string, id: string) {
  const key = draftKey(project, id);
  const current = () => useWorkflowStore.getState().drafts[key];
  while (current() && !current().sending && !current().error) {
    const sent = current().document;
    const saved = client.getQueryData<Workflow>(workflowKey(project, id));
    if (!saved) return;
    setDraft(key, { document: sent, error: null, sending: true });
    try {
      const { workflow, ...state } = await putWorkflow(id, sent, saved.revision);
      // another project may have been opened while the request was on its way
      if (client.getQueryData<ProjectState>(projectKey)?.path !== project) return setDraft(key, null);
      client.setQueryData(workflowKey(project, id), workflow);
      client.setQueryData(projectKey, state);
    } catch (error) {
      if (current()) setDraft(key, { document: current().document, error, sending: false });
      return;
    }
    const draft = current();
    if (!draft) return; // discarded meanwhile
    if (draft.document === sent) setDraft(key, null);
    else setDraft(key, { ...draft, sending: false });
  }
}

/** The open workflow, with the changes not yet in the project, and how to make and retry them. */
export function useWorkflowEditor(project: string, id: string | null) {
  const client = useQueryClient();
  const saved = useWorkflow(project, id);
  const key = draftKey(project, id ?? "");
  const draft = useWorkflowStore((state) => state.drafts[key]);
  const failed = Boolean(draft?.error);

  // a change that could not be saved is lost by closing the window
  useEffect(() => {
    if (!failed) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [failed]);

  /** The document on screen, read at the moment of the call (two changes can come before the next render). */
  const read = useCallback(
    () => useWorkflowStore.getState().drafts[key]?.document
      ?? client.getQueryData<Workflow>(workflowKey(project, id ?? ""))?.document,
    [client, key, project, id],
  );

  const edit = useCallback(
    (change: (document: WorkflowDocument) => WorkflowDocument) => {
      const before = read();
      if (!before || id === null) return;
      const next = change(before);
      if (next === before) return;
      const draft = useWorkflowStore.getState().drafts[key];
      // a new change tries again what had failed
      setDraft(key, { document: next, error: null, sending: draft?.sending ?? false });
      void send(client, project, id);
    },
    [client, key, project, id, read],
  );

  const retry = useCallback(async () => {
    const draft = useWorkflowStore.getState().drafts[key];
    if (!draft || id === null) return;
    // the project may hold another revision now: the draft goes on top of it
    try {
      await client.fetchQuery({ queryKey: workflowKey(project, id), queryFn: () => fetchWorkflow(id), staleTime: 0 });
    } catch (error) {
      return setDraft(key, { ...draft, error, sending: false });
    }
    setDraft(key, { ...draft, error: null, sending: false });
    await send(client, project, id);
  }, [client, key, project, id]);

  const discard = useCallback(() => {
    setDraft(key, null);
    void client.invalidateQueries({ queryKey: workflowKey(project, id ?? "") });
  }, [client, key, project, id]);

  return {
    loading: saved.isLoading,
    loadError: saved.data ? null : saved.error,
    document: draft?.document ?? saved.data?.document ?? null,
    graph: saved.data?.graph ?? null,
    read,
    edit,
    saveError: draft?.error ?? null,
    retry,
    discard,
  };
}
