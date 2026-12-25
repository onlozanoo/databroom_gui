/** The code of a workflow and the order of its steps in it (projects/workflow_code.py). */
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";

import { ApiError, runTask, sendJson } from "./client";
import { projectKey, workflowsKey } from "./projects";
import type { CodeLanguageId, EngineChoice, ProjectState } from "./types";
import type { RunScope } from "./workflowRuns";
import { fetchWorkflow, putWorkflow, workflowKey, type Workflow, type WorkflowDocument } from "./workflows";

/** What of a workflow is written: all of it, or some steps and what they need. */
export interface CodePart {
  scope: RunScope;
  targets: string[];
}

export const WHOLE: CodePart = { scope: "all", targets: [] };

export const ORDER_MODES = ["automatic", "assisted", "manual"] as const;
export type OrderMode = (typeof ORDER_MODES)[number];

/** How the steps are to be ordered in a script (``export_preferences`` of a workflow). */
export interface OrderPreference {
  order_mode: OrderMode;
  preferred_order: string[];
}

export interface ExportOrder {
  mode: OrderMode;
  nodes: string[];
  /** For each node that was not the only one that could go in its place, the others. */
  choices: Record<string, string[]>;
  /** For each node, those that it has to go after. */
  needs: Record<string, string[]>;
  /** What of the preference no longer matched the workflow. */
  added: string[];
  removed: string[];
  moved: string[];
  changed: boolean;
}

/** The lines of a node; ``inside``: the loop it is in, whose own lines have these too. */
export interface CodeSpan {
  node: string;
  inside: string | null;
  first: number;
  last: number;
}

export interface WorkflowCode {
  workflow: string;
  revision: string;
  language: CodeLanguageId;
  label: string;
  extension: string;
  code: string;
  spans: CodeSpan[];
  /** What the language cannot do: the script stops there. */
  /** ``code``: what the language does not have, when it is not a matter of the data. */
  problems: { node: string; inside: string | null; reason: string; code: string | null }[];
  /** What the script does in another way: its text in English, and what is needed to say it in other words. */
  notes: { code: string; text: string; values: Record<string, string> }[];
  order: ExportOrder;
  /** What the script calls each output of each node. */
  variables: Record<string, Record<string, string>>;
  names: Record<string, string>;
}

/** The workflow whose code is asked for. */
export interface CodeSource {
  project: string;
  id: string;
  /** As it is on screen. */
  document: WorkflowDocument;
  /** What its code comes from, besides itself (``useWorkflowOrigins``). */
  origins: unknown;
  /** The general engine, when neither the workflow nor the project sets one. */
  engine: EngineChoice;
  /** The revision of what is on screen, once the project has it; null when it does not get there. */
  settle: () => Promise<string | null>;
}

/** What the code of a workflow depends on: not on how it is drawn. */
const contentOf = ({ definition, execution, export_preferences, name }: WorkflowDocument) =>
  JSON.stringify([name, definition, execution ?? null, export_preferences ?? null]);

const path = (id: string, what: string) => `/workflows/${encodeURIComponent(id)}/${what}`;

/** Do ``ask`` with the revision of ``source``; once more when another window had changed only how it is drawn. */
async function atRevision<T>(client: QueryClient, source: CodeSource, ask: (revision: string) => Promise<T>): Promise<T> {
  const revision = await source.settle();
  if (revision === null) throw new ApiError("The last change is not in the project", 409, "workflow_not_saved");
  try {
    return await ask(revision);
  } catch (error) {
    if (!(error instanceof ApiError && error.code === "revision_conflict")) throw error;
    const queryKey = workflowKey(source.project, source.id);
    await client.cancelQueries({ queryKey, exact: true }); // one on its way could bring the revision of before
    const now = await client.fetchQuery({ queryKey, queryFn: () => fetchWorkflow(source.id), staleTime: 0 });
    if (now.revision === revision || contentOf(now.document) !== contentOf(source.document)) throw error;
    return ask(now.revision);
  }
}

/** The script of a workflow, or of a part of it. Except in Databroom's own language all the data is looked at to write
 *  it: when it is a lot it waits (``limit``) until it is asked for (``generate``). */
export function useWorkflowCode(source: CodeSource, part: CodePart, language: CodeLanguageId) {
  const client = useQueryClient();
  const content = useMemo(() => contentOf(source.document), [source.document]);
  const origins = useMemo(() => JSON.stringify(source.origins), [source.origins]);
  const key = [
    ...workflowsKey, "code", source.project, source.id, language, part.scope, part.targets.join("|"), content, origins, source.engine,
  ] as const;
  const wanted = key.join("\n");
  /** What was asked for by hand, whatever it takes. */
  const asked = useRef<string | null>(null);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => atRevision(client, source, (revision) => runTask<WorkflowCode>("POST", path(source.id, "code"), {
      ...part, revision, language, engine: source.engine, automatic: asked.current !== wanted,
    }, signal)),
    enabled: source.document.definition.nodes.length > 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false, // what could not be written is asked for again by hand
    retry: false,
  });
  const { refetch } = query;
  const generate = useCallback(() => {
    asked.current = wanted;
    void refetch();
  }, [wanted, refetch]);
  const error = query.isFetching ? null : query.error;
  const limited = error instanceof ApiError && error.code === "automatic_limit";
  return {
    /** Undefined while it is written, or when it could not be. */
    data: query.data,
    writing: query.isFetching,
    error: limited ? null : error,
    limit: limited ? error.details as { bytes?: number; limit?: number } : null,
    generate,
  };
}

export type WorkflowCodeQuery = ReturnType<typeof useWorkflowCode>;

/** The order of all the steps with a preference that is not kept yet. */
export function useExportOrder(document: WorkflowDocument, preference: OrderPreference) {
  const { definition } = document;
  return useQuery({
    queryKey: [...workflowsKey, "order", JSON.stringify([definition.nodes, definition.edges]), JSON.stringify(preference)],
    queryFn: ({ signal }) => sendJson<ExportOrder>("POST", "/workflows/order", {
      document: { ...document, export_preferences: preference },
    }, signal),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** Keep the order in a workflow that is not being edited. */
export function useSaveOrder(project: string, id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (preference: OrderPreference) => {
      const saved = client.getQueryData<Workflow>(workflowKey(project, id)) ?? await fetchWorkflow(id);
      return putWorkflow(id, withOrder(saved.document, preference), saved.revision);
    },
    onSuccess: ({ workflow, ...state }) => {
      if (client.getQueryData<ProjectState>(projectKey)?.path !== project) return; // another one was opened
      client.setQueryData(workflowKey(project, id), workflow);
      client.setQueryData(projectKey, state);
    },
  });
}

/** The order a workflow asks for; what is not one of the known ways is the automatic one. */
export function orderOf(document: WorkflowDocument): OrderPreference {
  const { order_mode, preferred_order } = (document.export_preferences ?? {}) as { order_mode?: unknown; preferred_order?: unknown };
  return {
    order_mode: ORDER_MODES.find((mode) => mode === order_mode) ?? "automatic",
    preferred_order: Array.isArray(preferred_order) ? preferred_order.filter((id) => typeof id === "string") : [],
  };
}

export const withOrder = (document: WorkflowDocument, preference: OrderPreference): WorkflowDocument =>
  ({ ...document, export_preferences: { ...(document.export_preferences as object | undefined), ...preference } });

export interface NotebookVariables extends CodePart {
  language: CodeLanguageId;
  name: string;
  /** Another folder; omitted: the project's scripts/ folder. */
  folder?: string;
  overwrite?: boolean;
}

/** Writes the script as a Jupyter notebook; ``written`` is the path of the file. */
export function useExportWorkflowNotebook(source: CodeSource) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: NotebookVariables) => atRevision(client, source, (revision) =>
      runTask<{ written: string }>("POST", path(source.id, "notebook"), { ...variables, revision, engine: source.engine })),
  });
}
