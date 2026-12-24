/** Running a workflow and what its runs left (projects/workflow_runs.py). */
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { getJson, runTask, sendJson } from "./client";
import type { Scalar, UsedParameter } from "./parameters";
import { runsOf } from "./projects";
import type { CellValue, DatasetProfile, Engine, EngineChoice } from "./types";
import { workflowKey } from "./workflows";

export type RunMode = "full" | "preview";
export type RunScope = "all" | "until" | "selection" | "branch";
export type RunStatus = "success" | "partial" | "failed" | "cancelled";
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
  /** It was not computed: nothing it depends on had changed. */
  cached: boolean;
  /** Where its rows were taken from; null: nothing needed them. */
  cached_in: "memory" | "disk" | null;
  engine: Engine | null;
  conversions: Conversion[];
  seconds: number;
  code: string | null;
  message: string | null;
  /** Every time it failed, also when it worked in the end. */
  failures: { message: string; type: string; seconds: number }[];
  /** What was used in its place after failing. */
  fallback: { kind: "input" | "connection"; node: string } | null;
  /** The one it gave instead of computing anything. */
  snapshot: { path: string; sha256: string; taken_at: string | null } | null;
  /** What it was made from and the version it used (missing in older records). */
  component?: { id: string; name: string | null; mode: "pinned" | "live"; digest: string } | null;
  /** The values it was given from somewhere else, by where they went (missing in older records). */
  values?: Record<string, Scalar>;
  /** The one it took out of its table. */
  value?: Scalar;
  details?: Record<string, unknown> | null;
  /** What made it changed since. */
  stale: boolean;
  /** Where its rows are now; null: they have to be computed again. */
  kept: "result" | "memory" | "disk" | null;
}

export interface WorkflowRun {
  run_id: string;
  mode: RunMode;
  scope: RunScope;
  targets: string[];
  /** ``partial``: something failed, and what did not depend on it got to its end. */
  status: RunStatus;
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
  /** What each parameter was worth, and where that came from. */
  parameters?: UsedParameter[];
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
  /** Values of parameters only for this run. */
  parameters?: Record<string, Scalar>;
}

/** The values that were only for a run, to have it again. */
export const givenIn = (run: Pick<WorkflowRun, "parameters">): Record<string, Scalar> => Object.fromEntries(
  (run.parameters ?? []).filter((item) => item.level === "run").map((item) => [item.id, item.value]),
);

const url = (id: string, rest: string) => `/workflows/${encodeURIComponent(id)}/${rest}`;

export const runsKey = runsOf;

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

export type Progress = Record<RunMode, Record<string, NodeStatus | "queued" | "running" | "retrying"> | null>;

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

export const publishRun = (id: string, run: string, targets: Record<string, PublishTarget>, overwrite: boolean, partial = false) =>
  runTask<{ written: Record<string, string> }>("POST", url(id, `runs/${run}/publish`), { targets, overwrite, allow_partial: partial });

/** A complete run as it was written down: with what it read and wrote, and without the columns of each node. */
export interface RunRecord {
  run_id: string;
  scope: RunScope;
  targets: string[];
  status: RunStatus;
  seconds: number;
  started_at: string;
  automatic: boolean;
  sources: Record<string, { files: { path: string; bytes: number | null; modified: string | null }[]; steps: number }>;
  /** The files written with its results, and the datasets made from them (``dataset``). */
  artifacts: { node_id: string; name: string; path: string; written_at: string; dataset?: { id: string; linked: boolean } }[];
  /** Missing in older records. */
  parameters?: UsedParameter[];
  nodes: Omit<NodeRun, "columns" | "stale" | "kept">[];
}

// under the key of the runs: whatever makes those be asked again does the same with this
const historyKey = (project: string, id: string) => [...runsKey(project, id), "history"] as const;

/** The complete runs of a workflow, the newest first. */
export function useRunHistory(project: string, id: string) {
  return useQuery({
    queryKey: historyKey(project, id), queryFn: () => getJson<RunRecord[]>(url(id, "history")), retry: false,
  });
}

export function useForgetHistory(project: string, id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => sendJson<RunRecord[]>("DELETE", url(id, "history")),
    onSuccess: (left) => client.setQueryData(historyKey(project, id), left),
  });
}

/** Put a run that has just ended in what is known, in the place of the one of its mode. */
export function keepRun(client: QueryClient, project: string, id: string, run: WorkflowRun) {
  client.setQueryData<WorkflowRun[]>(runsKey(project, id), (known = []) =>
    [...known.filter((item) => item.mode !== run.mode), run]);
}
