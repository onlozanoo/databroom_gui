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
/** ``skipped``: a decision chose another branch, which is not a failure. */
export type NodeStatus = "success" | "failed" | "blocked" | "not_run" | "cancelled" | "skipped";

/** An input that came in the other engine, or the table given to a source (``node`` null). */
export interface Conversion {
  port: string;
  node: string | null;
  from: Engine;
  to: Engine;
  rows: number;
}

export type Severity = "info" | "warning" | "critical";

/** What a rule of an ``assert`` gave: one for each column when it looks at several. */
export interface CheckResult {
  /** The position of the rule. */
  check: number;
  name: string;
  type: string;
  columns: string;
  /** The percentage of rows that can fail before each severity. */
  limits: Partial<Record<Severity, number>>;
  passed: boolean;
  /** Of the most serious limit it goes over. */
  severity: Severity | null;
  /** Null: it is about the whole table, or could not be checked. */
  n_rows: number | null;
  n_failed: number | null;
  pct_failed: number | null;
  reason: string | null;
  /** Those of the names of a condition about the whole table. */
  values: Record<string, Scalar>;
}

/** A table as it was shown: its first rows, of ``total``. */
export interface ShownTable {
  columns: string[];
  rows: CellValue[][];
  total: number;
}

export interface Shown {
  text: string | null;
  table: ShownTable | null;
}

/** What a loop gathered, in the order of its rounds: of a dictionary, each value with that of its round. */
export interface Gathered {
  as: "list" | "tuple" | "set" | "dict";
  type: string;
  key_type?: string;
  items: (Scalar | [Scalar, Scalar])[];
}

/** One of the things a loop gives. */
export interface LoopOutput {
  name: string;
  type: string;
  rows: number | null;
  columns: { name: string; dtype: string }[] | null;
  value: Gathered | null;
}

export interface RoundRun {
  /** From 1. */
  number: number;
  value: Scalar;
  status: "success" | "failed" | "cancelled" | "not_run";
  message: string | null;
  /** The node inside that failed. */
  node: string | null;
  /** The rules of an assert that stopped it. */
  checks?: CheckResult[] | null;
  /** How many each output got. */
  rows: Record<string, number>;
  shown: ({ node: string } & Shown)[];
  left_out: string[];
}

export interface NodeRounds {
  total: number;
  values: Scalar[];
  /** Those that ran: a single one in a preview. */
  ran: RoundRun[];
  /** The outputs that no round gave. */
  left_out: string[];
}

export interface Warning {
  code: string;
  message: string;
  /** In a loop: which node inside says it, and in how many rounds, with the values of the first ones. */
  node?: string;
  rounds?: { count: number; values: Scalar[] };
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
  /** The output that was chosen, and the ones whose condition was also met (missing in older records, as the next ones). */
  decision?: { port: string; also: string[] } | null;
  /** The decision that left it out, and the output that was chosen instead. */
  omitted_by?: { node: string; port: string } | null;
  /** The branches that reached it, and the ones that did not run. */
  branches?: { used: string[]; missing: string[] } | null;
  checks?: CheckResult[] | null;
  /** Of a loop: how its rounds went, and each thing it gives, by its port. */
  rounds?: NodeRounds | null;
  outputs?: Record<string, LoopOutput> | null;
  shown?: Shown | null;
  /** It went well, but something has to be known. */
  warnings?: Warning[];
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
  /** Those whose branch did not run. */
  skipped_outputs?: Record<string, string>;
  /** What each parameter was worth, and where that came from. */
  parameters?: UsedParameter[];
  /** The round of a loop that was run to see its inside: the nodes are those in there. */
  loop?: { node: string; number: number; value: Scalar; total: number; values: Scalar[] } | null;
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
  /** The value of the round of each loop that a preview runs. */
  rounds?: Record<string, Scalar>;
  /** Run one round of it to see its inside: the ``targets`` are nodes in there. */
  loop?: string | null;
}

/** The values that were only for a run, to have it again. */
export const givenIn = (run: Pick<WorkflowRun, "parameters">): Record<string, Scalar> => Object.fromEntries(
  (run.parameters ?? []).filter((item) => item.level === "run").map((item) => [item.id, item.value]),
);

const url = (id: string, rest: string) => `/workflows/${encodeURIComponent(id)}/${rest}`;

export const runsKey = runsOf;

/** The last complete run and the last preview, and those of the last round that was looked inside. */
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

type NodesUnderWay = Record<string, NodeStatus | "queued" | "running" | "retrying">;
export interface Progress extends Record<RunMode, NodesUnderWay | null> {
  /** Of the round that is run to see the inside of a loop. */
  inside?: NodesUnderWay | null;
  /** How many each loop of the complete run has done. */
  rounds?: Record<string, { done: number; total: number }> | null;
}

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

/** Which of the tables of a node: that of one of its outputs, and only the rows of a round of a loop (from 1). */
export interface TableAsked {
  node: string;
  port?: string;
  round?: number;
}

const askedTable = ({ node, port, round }: TableAsked) => new URLSearchParams({
  node, ...(port === undefined ? {} : { port }), ...(round === undefined ? {} : { round: String(round) }),
});

export function useRunRows(
  project: string, id: string, run: string | undefined, table: TableAsked, offset: number, limit: number,
) {
  const { node, port = null, round = null } = table;
  return useQuery({
    queryKey: ["workflow-results", project, id, run, node, port, round, "rows", offset],
    queryFn: () => getJson<RunRows>(url(id, `runs/${run}/rows?${askedTable(table)}&offset=${offset}&limit=${limit}`)),
    enabled: run !== undefined,
    retry: false,
    staleTime: Infinity, // the results of a run do not change
    gcTime: 60_000,
    // while other rows, or a new run, of the same table are on their way
    placeholderData: (previous: RunRows | undefined, query) =>
      (query?.queryKey[4] === node && query.queryKey[5] === port && query.queryKey[6] === round ? previous : undefined),
  });
}

/** The rows that do not meet the rule ``check`` of an ``assert``, for one of its ``columns`` when it looks at several. */
export function useFailingRows(
  project: string, id: string, run: string, node: string, { check, columns }: Pick<CheckResult, "check" | "columns">,
  offset: number, limit: number,
) {
  const asked = new URLSearchParams({ node, check: String(check), columns, offset: String(offset), limit: String(limit) });
  return useQuery({
    queryKey: ["workflow-results", project, id, run, node, "failing", check, columns, offset],
    queryFn: () => getJson<RunRows>(url(id, `runs/${run}/failing-rows?${asked}`)),
    retry: false,
    staleTime: Infinity,
    gcTime: 60_000,
    placeholderData: (previous: RunRows | undefined) => previous,
  });
}

export function useRunProfile(project: string, id: string, run: string | undefined, table: TableAsked) {
  return useQuery({
    queryKey: ["workflow-results", project, id, run, table.node, table.port ?? null, table.round ?? null, "profile"],
    queryFn: () => getJson<DatasetProfile & { sample: boolean }>(url(id, `runs/${run}/profile?${askedTable(table)}`)),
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
  /** It came with the workflow, from another project. */
  imported?: boolean;
  scope: RunScope;
  targets: string[];
  status: RunStatus;
  seconds: number;
  started_at: string;
  automatic: boolean;
  sources: Record<string, { files: { path: string; bytes: number | null; modified: string | null }[]; steps: number }>;
  /** The files written with its results, and the datasets made from them (``dataset``). */
  artifacts: { node_id: string; name: string; path: string; written_at: string; dataset?: { id: string; linked: boolean } }[];
  /** Missing in older records, as the next one. */
  parameters?: UsedParameter[];
  skipped_outputs?: Record<string, string>;
  nodes: (Omit<NodeRun, "columns" | "stale" | "kept" | "rounds" | "outputs" | "shown"> & {
    /** Of a loop, how many went well and how many failed. */
    rounds?: { total: number; done: number; failed: number } | null;
  })[];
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

/** Put a run that has just ended in what is known, in the place of the one of its mode: of the workflow, or of the inside
 *  of a loop. */
export function keepRun(client: QueryClient, project: string, id: string, run: WorkflowRun) {
  client.setQueryData<WorkflowRun[]>(runsKey(project, id), (known = []) =>
    [...known.filter((item) => item.mode !== run.mode || Boolean(item.loop) !== Boolean(run.loop)), run]);
}
