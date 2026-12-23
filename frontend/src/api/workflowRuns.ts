/** Running a workflow and what its runs left (projects/workflow_runs.py). */
import { useQuery, type QueryClient } from "@tanstack/react-query";

import { getJson, runTask } from "./client";
import type { CellValue, DatasetProfile, Engine, EngineChoice } from "./types";
import { workflowKey } from "./workflows";

export type RunMode = "full" | "preview";
export type RunScope = "all" | "until" | "selection" | "branch";
export type NodeStatus = "success" | "failed" | "blocked" | "not_run" | "cancelled";

/** An input that came in the other engine, or the table given to a source (``node`` null). */
export interface Conversion {
  port: string;
  node: string | null;
  from: Engine;
  to: Engine;
  rows: number;
}

export interface NodeRun {
  node_id: string;
  status: NodeStatus;
  rows: number | null;
  columns: { name: string; dtype: string }[] | null;
  /** Made from only the first rows of a source. */
  sample: boolean;
  /** And something on the way looks at other rows, so it may differ from the complete result. */
  approximate: boolean;
  cached: boolean;
  engine: Engine | null;
  conversions: Conversion[];
  seconds: number;
  code: string | null;
  message: string | null;
  details?: Record<string, unknown> | null;
  /** What made it changed since. */
  stale: boolean;
}

export interface WorkflowRun {
  run_id: string;
  mode: RunMode;
  scope: RunScope;
  targets: string[];
  status: "success" | "failed" | "cancelled";
  seconds: number;
  started_at: string;
  revision: string;
  /** Rows read of each source in a preview, and the general engine it was asked with. */
  sample_rows: number;
  engine: EngineChoice | null;
  /** Whether any of its nodes is. */
  stale: boolean;
  /** The results that can be written to files: node id -> name. */
  outputs: Record<string, string>;
  nodes: NodeRun[];
}

export interface RunRequest {
  revision: string;
  scope: RunScope;
  targets: string[];
  mode: RunMode;
  sample_rows: number;
  engine: EngineChoice;
  /** Nobody asked for it: the server refuses it when it would read too much. */
  automatic: boolean;
}

const url = (id: string, rest: string) => `/workflows/${encodeURIComponent(id)}/${rest}`;

export const runsKey = (project: string, id: string) => [...workflowKey(project, id), "runs"] as const;

/** The last complete run and the last preview. */
export function useWorkflowRuns(project: string, id: string | null) {
  return useQuery({
    queryKey: runsKey(project, id ?? ""),
    queryFn: () => getJson<WorkflowRun[]>(url(id!, "runs")),
    enabled: id !== null,
    retry: false,
  });
}

/** ``onTask``: the run is taking long and this is its task. */
export const startRun = (id: string, request: RunRequest, onTask: (task: string) => void) =>
  runTask<WorkflowRun>("POST", url(id, "run"), request, undefined, onTask);

export type Progress = Record<RunMode, Record<string, NodeStatus | "queued" | "running"> | null>;

/** How the runs under way go, asked while there is one. */
export function useRunProgress(project: string, id: string | null, running: boolean) {
  const query = useQuery({
    queryKey: [...workflowKey(project, id ?? ""), "progress"],
    queryFn: () => getJson<Progress>(url(id!, "progress")),
    enabled: id !== null && running,
    refetchInterval: 400,
    gcTime: 0,
    retry: false,
  });
  return running ? query.data : undefined;
}

export interface RunRows {
  columns: { name: string; dtype: string }[];
  rows: CellValue[][];
  total: number;
  offset: number;
  sample: boolean;
}

export function useRunRows(project: string, id: string, run: string | undefined, node: string, offset: number, limit: number) {
  return useQuery({
    queryKey: ["workflow-results", project, id, run, node, "rows", offset],
    queryFn: () => getJson<RunRows>(url(id, `runs/${run}/rows?node=${encodeURIComponent(node)}&offset=${offset}&limit=${limit}`)),
    enabled: run !== undefined,
    retry: false,
    staleTime: Infinity, // the results of a run do not change
    gcTime: 60_000,
    // while other rows, or a new run, of the same node are on their way
    placeholderData: (previous: RunRows | undefined, query) => (query?.queryKey[4] === node ? previous : undefined),
  });
}

export function useRunProfile(project: string, id: string, run: string | undefined, node: string) {
  return useQuery({
    queryKey: ["workflow-results", project, id, run, node, "profile"],
    queryFn: () => getJson<DatasetProfile & { sample: boolean }>(url(id, `runs/${run}/profile?node=${encodeURIComponent(node)}`)),
    enabled: run !== undefined,
    retry: false,
    staleTime: Infinity,
    gcTime: 60_000,
  });
}

export interface PublishTarget {
  folder: string;
  name: string;
  format: string;
}

export const publishRun = (id: string, run: string, targets: Record<string, PublishTarget>, overwrite: boolean) =>
  runTask<{ written: Record<string, string> }>("POST", url(id, `runs/${run}/publish`), { targets, overwrite });

/** Put a run that has just ended in what is known, in the place of the one of its mode. */
export function keepRun(client: QueryClient, project: string, id: string, run: WorkflowRun) {
  client.setQueryData<WorkflowRun[]>(runsKey(project, id), (known = []) =>
    [...known.filter((item) => item.mode !== run.mode), run]);
}
