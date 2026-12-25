/**
 * When a workflow runs and what is known of its nodes. The server runs it and keeps the results; here is only what starts
 * a run: the person, or the mode of the workflow (``execution.mode``):
 *
 * - ``manual``: nothing by itself.
 * - ``hybrid``: the preview of the selected node, on the first rows, a moment after a change.
 * - ``reactive``: also the complete run, of which only what changed is computed (the rest is in the server's memory).
 *
 * What starts by itself stops when it takes too long, and the server refuses it when it would read too much.
 *
 * With the inside of a loop on screen, what runs is one of its rounds: by itself only its previews, and the complete run
 * waits until the workflow is on screen again.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";

import { ApiError } from "../../api/client";
import { projectKey } from "../../api/projects";
import { cancelTask } from "../../api/tasks";
import type { EngineChoice, ProjectState } from "../../api/types";
import {
  keepRun, runsKey, startRun, useRunProgress, useWorkflowRuns, type NodeRun, type Progress, type RunMode,
  type RunScope, type WorkflowRun,
} from "../../api/workflowRuns";
import type { WorkflowDocument, WorkflowGraph } from "../../api/workflows";
import type { Scalar } from "../../api/parameters";
import { dependencies, isFrozen, usesParameter } from "./graphAdapter";
import type { Rounds } from "./loops";
import { failedRounds } from "./outcome";

export const EXECUTION_MODES = ["manual", "hybrid", "reactive"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const modeOf = (document: WorkflowDocument | null): ExecutionMode => {
  const mode = document?.execution?.mode as ExecutionMode;
  return EXECUTION_MODES.includes(mode) ? mode : "hybrid";
};

export const ERROR_POLICIES = ["fail_fast", "fail_branch"] as const;
export type ErrorPolicy = (typeof ERROR_POLICIES)[number];

export const policyOf = (document: WorkflowDocument | null): ErrorPolicy =>
  (document?.execution?.error_policy === "fail_branch" ? "fail_branch" : "fail_fast");

/** Until nothing changed for this long, nothing starts by itself. */
export const DEBOUNCE_MS: Record<RunMode, number> = { preview: 400, full: 1200 };
/** What started by itself is given up after this long. */
export const AUTOMATIC_MS: Record<RunMode, number> = { preview: 20_000, full: 60_000 };

export const SAMPLE_SIZES = [100, 1000, 10_000, 100_000];
export const RESULTS_STORAGE_KEY = "databroom.results";
export const MIN_RESULTS_HEIGHT = 120;
export const MAX_RESULTS_HEIGHT = 640;
export const DEFAULT_RESULTS_HEIGHT = 240;

interface ResultsState {
  height: number;
  collapsed: boolean;
  sampleRows: number;
  set: (change: Partial<Omit<ResultsState, "set">>) => void;
}

function readResults(): Omit<ResultsState, "set"> {
  let saved: Partial<ResultsState> = {};
  try {
    saved = JSON.parse(localStorage.getItem(RESULTS_STORAGE_KEY) ?? "{}") as Partial<ResultsState>;
  } catch {
    // as if nothing had been saved
  }
  return {
    height: heightWithin(Number(saved.height) || DEFAULT_RESULTS_HEIGHT),
    collapsed: saved.collapsed === true,
    sampleRows: SAMPLE_SIZES.includes(saved.sampleRows!) ? saved.sampleRows! : 1000,
  };
}

const heightWithin = (height: number) => Math.min(MAX_RESULTS_HEIGHT, Math.max(MIN_RESULTS_HEIGHT, Math.round(height)));

/** The panel of results and the size of the samples, remembered on this computer. */
export const useResults = create<ResultsState>((set, get) => ({
  ...readResults(),
  set: (change) => {
    const { set: _, ...now } = { ...get(), ...change };
    const next = { ...now, height: heightWithin(now.height) };
    localStorage.setItem(RESULTS_STORAGE_KEY, JSON.stringify(next));
    set(next);
  },
}));

/** The nodes that only feed frozen ones: a complete run leaves them out, as nothing uses what they give. */
export function idleNodes(document: WorkflowDocument): Set<string> {
  const { nodes } = document.definition;
  const edges = dependencies(document);
  const frozen = new Set(nodes.filter(isFrozen).map((node) => node.id));
  const idle = new Set<string>();
  for (let grown = frozen.size > 0; grown;) {
    grown = false;
    for (const { id } of nodes) {
      const users = edges.filter((edge) => edge.from.node === id).map((edge) => edge.to.node);
      if (!idle.has(id) && users.length && users.every((user) => frozen.has(user) || idle.has(user))) {
        idle.add(id);
        grown = true;
      }
    }
  }
  return idle;
}

/** The nodes that can run: neither they nor anything they depend on has a problem. A frozen one depends on nothing. */
export function runnableNodes(document: WorkflowDocument, graph: WorkflowGraph): Set<string> {
  const { nodes } = document.definition;
  const broken = around(document, graph.issues.flatMap((issue) =>
    issue.node_id ?? document.definition.edges.find((edge) => edge.id === issue.edge_id)?.to.node ?? []));
  return new Set(nodes.filter((node) => !broken.has(node.id)).map((node) => node.id));
}

/** ``ids`` and the nodes that depend on them, or with ``before`` those they depend on. A frozen one depends on nothing. */
function around(document: WorkflowDocument, ids: string[], before = false): Set<string> {
  const frozen = new Set(document.definition.nodes.filter(isFrozen).map((node) => node.id));
  const edges = dependencies(document).filter((edge) => !frozen.has(edge.to.node))
    .map(({ from, to }) => (before ? [to.node, from.node] : [from.node, to.node]));
  const found = new Set(ids);
  const pending = [...found];
  while (pending.length) {
    const at = pending.pop();
    for (const [from, to] of edges) {
      if (from === at && !found.has(to)) {
        found.add(to);
        pending.push(to);
      }
    }
  }
  return found;
}

/** The ids of the parameters that some node needs and have no value that can be used; with ``what``, only of what that
 *  would run. */
export function lackingParameters(
  document: WorkflowDocument, graph: WorkflowGraph, what?: Pick<Asked, "scope" | "targets">,
): string[] {
  const lacking = (graph.parameters ?? []).filter((item) => item.code !== null);
  if (!lacking.length) return [];
  const { nodes } = document.definition;
  const idle = idleNodes(document);
  const wanted = !what || what.scope === "all" ? nodes.filter((node) => !idle.has(node.id)).map((node) => node.id)
    : what.scope === "branch" ? [...around(document, what.targets)] : what.targets;
  const planned = around(document, wanted, true);
  const users = nodes.filter((node) => planned.has(node.id) && !isFrozen(node));
  return lacking.filter(({ id }) => users.some((node) => usesParameter(node, id))).map((item) => item.id);
}

/** The nodes that cannot run until a parameter is given a value: nothing starts by itself for them. */
export function waitingNodes(document: WorkflowDocument, graph: WorkflowGraph): Set<string> {
  const lacking = (graph.parameters ?? []).filter((item) => item.code !== null);
  return around(document, document.definition.nodes
    .filter((node) => !isFrozen(node) && lacking.some(({ id }) => usesParameter(node, id))).map((node) => node.id));
}

export type NodeState =
  | "unconfigured" | "ready" | "stale" | "queued" | "running" | "retrying" | "success" | "failed" | "blocked" | "cancelled"
  /** It failed, and something else is used in its place. */
  | "fallback"
  /** A decision chose another branch. */
  | "skipped"
  /** It went well, and some rule that only warns was not met. */
  | "warned";

const UNDER_WAY = ["running", "retrying", "queued"];

/** What a node of a run is at. */
export function stateOf(run: NodeRun): NodeState {
  if (run.stale) return "stale";
  if (run.status !== "success") return run.status as NodeState;
  return run.fallback ? "fallback" : isWarned(run) ? "warned" : "success";
}

/** Whether a rule of the node was not met without stopping it (one that only warns, or any in a preview), or some rounds
 *  of a loop failed. */
export const isWarned = ({ warnings, rounds }: Pick<NodeRun, "warnings"> & { rounds?: Parameters<typeof failedRounds>[0] }): boolean =>
  Boolean(warnings?.some((item) => item.code === "check_warning" || item.code === "checks_failed")) || failedRounds(rounds) > 0;

export interface NodeInfo {
  state: NodeState;
  /** The result the state speaks of. */
  run?: NodeRun;
  /** Of a loop under way: how many of its rounds are done. */
  rounds?: { done: number; total: number };
}

const nodeOf = (run: WorkflowRun | undefined, id: string) => {
  const node = run?.nodes.find((item) => item.node_id === id);
  return node && node.status !== "not_run" ? node : undefined;
};

/** The result of a node to show first: a current one before an old one, and a complete one before a preview. */
export function bestRun(runs: Partial<Record<RunMode, WorkflowRun>>, id: string): RunMode | null {
  const found = (["full", "preview"] as const).filter((mode) => nodeOf(runs[mode], id));
  return found.find((mode) => !nodeOf(runs[mode], id)!.stale) ?? found[0] ?? null;
}

/** The one whose rows are shown first: a branch that was not chosen only has them in a preview. */
export function shownRun(runs: Partial<Record<RunMode, WorkflowRun>>, id: string): RunMode | null {
  const best = bestRun(runs, id);
  const preview = nodeOf(runs.preview, id);
  const omitted = best === "full" && nodeOf(runs.full, id)!.status === "skipped";
  return omitted && preview && !preview.stale && preview.status !== "skipped" ? "preview" : best;
}

/** What each node is at. */
export function nodeStates(
  document: WorkflowDocument, runnable: Set<string>, runs: Partial<Record<RunMode, WorkflowRun>>, progress: Progress | undefined,
): Record<string, NodeInfo> {
  return Object.fromEntries(document.definition.nodes.map(({ id }): [string, NodeInfo] => {
    const doing = [progress?.full?.[id], progress?.preview?.[id]].find((item) => UNDER_WAY.includes(item ?? ""));
    if (doing) return [id, { state: doing as NodeState, ...(progress?.rounds?.[id] ? { rounds: progress.rounds[id] } : {}) }];
    if (!runnable.has(id)) return [id, { state: "unconfigured" }];
    const mode = bestRun(runs, id);
    const run = mode ? nodeOf(runs[mode], id)! : undefined;
    if (!run) return [id, { state: "ready" }];
    return [id, { state: stateOf(run), run }];
  }));
}

export interface Asked {
  scope: RunScope;
  targets: string[];
  mode: RunMode;
  /** Values of parameters only for this run. */
  parameters?: Record<string, Scalar>;
  /** The round of each loop, over the ones chosen. */
  rounds?: Rounds;
}

/** Whether a run is of the round of ``loop`` that was chosen: the first one, when none is. */
export const isOfRound = (run: WorkflowRun, loop: string, rounds: Rounds): boolean => run.loop?.node === loop
  && (loop in rounds ? run.loop.value === rounds[loop] : run.loop.number === 1);

/** Whether a preview of a workflow ran the round that is chosen of each of its loops. */
export const hasRounds = (run: WorkflowRun, rounds: Rounds): boolean => run.nodes.every(({ node_id: id, rounds: ran }) => {
  const [only] = ran?.ran ?? [];
  if (!only) return true;
  return id in rounds ? only.value === rounds[id] || !ran!.values.includes(rounds[id]) : only.number === 1;
});

interface Under {
  /** Known once the run takes long. */
  task: string | null;
  automatic: boolean;
  cancelled: boolean;
}

export type RunNotice = { kind: "limit" | "slow"; mode: RunMode; details?: Record<string, unknown> | null };

interface ExecutionProps {
  project: string;
  id: string | null;
  /** What is on screen: the workflow, or the inside of ``loop``. */
  document: WorkflowDocument | null;
  graph: WorkflowGraph | null;
  loop: string | null;
  /** The round of each loop that is run when it is only one. */
  rounds: Rounds;
  /** No round of the loop on screen can run: what is wrong is outside it, or it waits for a value. */
  closed: { problem: boolean; waits: boolean };
  /** The round chosen of the loop on screen is not there any more. */
  onRoundGone: () => void;
  /** The revision the project holds, and whether something on screen is not in it yet. */
  revision: string | null;
  /** What the results come from, besides the workflow: the datasets, whose steps change what they give, and the pipelines
   *  and operations of the project. */
  origins: unknown;
  unsent: boolean;
  /** Resolves to the revision with all that is on screen, or null when it could not be sent. */
  settle: () => Promise<string | null>;
  engine: EngineChoice;
  /** The only node selected. */
  selected: string | null;
}

export function useExecution({
  project, id, document, graph, loop, rounds, closed, onRoundGone, revision, origins, unsent, settle, engine, selected,
}: ExecutionProps) {
  const client = useQueryClient();
  const query = useWorkflowRuns(project, id);
  const { sampleRows, collapsed } = useResults();
  const [under, setUnder] = useState<Partial<Record<RunMode, Under>>>({});
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<RunNotice | null>(null);
  const latest = useRef<Partial<Record<RunMode, Under>>>({});
  const mode = modeOf(document);

  const runs = useMemo(
    () => Object.fromEntries((query.data ?? []).filter((run) => (loop === null ? !run.loop : isOfRound(run, loop, rounds)))
      .map((run) => [run.mode, run])) as Partial<Record<RunMode, WorkflowRun>>,
    [query.data, loop, rounds],
  );
  // a change can make old some of the results
  const asked = useRef({ revision, origins });
  useEffect(() => {
    if (asked.current.revision === revision && asked.current.origins === origins) return;
    asked.current = { revision, origins };
    if (id !== null) void client.invalidateQueries({ queryKey: runsKey(project, id) });
  }, [client, id, origins, project, revision]);
  const running = Boolean(under.full || under.preview);
  const underWay = useRunProgress(project, id, running);
  const progress = useMemo(
    () => (loop === null || !underWay ? underWay : { full: underWay.inside ?? null, preview: null }), [loop, underWay],
  );
  const { problem, waits } = closed;
  const runnable = useMemo(
    () => (document && graph && !problem ? runnableNodes(document, graph) : new Set<string>()), [document, graph, problem],
  );
  const states = useMemo(
    () => (document ? nodeStates(document, runnable, runs, progress) : {}), [document, runnable, runs, progress],
  );

  const give = useCallback((what: Under) => {
    what.cancelled = true;
    // one that has not become a task yet is cancelled when it does, or its answer is ignored
    if (what.task) void cancelTask(what.task).catch(() => undefined);
  }, []);
  const cancel = useCallback((which: RunMode) => {
    const what = latest.current[which];
    if (what) give(what);
  }, [give]);

  const start = useCallback(async (what: Asked, automatic = false) => {
    if (id === null) return;
    const previous = latest.current[what.mode];
    if (previous) give(previous);
    const mine: Under = { task: null, automatic, cancelled: false };
    latest.current[what.mode] = mine;
    setUnder((all) => ({ ...all, [what.mode]: mine }));
    setNotice(null);
    if (!automatic) setError(null);
    const current = () => latest.current[what.mode] === mine;
    const elsewhere = () => client.getQueryData<ProjectState>(projectKey)?.path !== project;
    let slow = false;
    const timer = automatic ? setTimeout(() => {
      slow = true;
      give(mine);
    }, AUTOMATIC_MS[what.mode]) : undefined;
    try {
      const base = await settle();
      if (base === null || mine.cancelled) return;
      const chosen = { ...rounds, ...what.rounds };
      const one = what.mode === "preview" || loop !== null;
      const run = await startRun(id, {
        ...what, revision: base, sample_rows: useResults.getState().sampleRows, engine, automatic,
        loop: loop ?? undefined, rounds: one && Object.keys(chosen).length ? chosen : undefined,
      }, (task) => {
        mine.task = task;
        if (mine.cancelled) give(mine);
      });
      // an answer that was given up, or of another opening of the project, is not shown; the server says what it keeps
      if (current() && !mine.cancelled && !elsewhere()) keepRun(client, project, id, run);
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : null;
      if (!current() || elsewhere() || code === "task_cancelled" || code === "revision_conflict") return;
      if (code === "workflow_unknown_round") onRoundGone();
      if (code === "automatic_limit") setNotice({ kind: "limit", mode: what.mode, details: (failure as ApiError).details });
      else setError(failure);
    } finally {
      clearTimeout(timer);
      if (current()) {
        latest.current[what.mode] = undefined;
        setUnder((all) => ({ ...all, [what.mode]: undefined }));
        if (slow) setNotice({ kind: "slow", mode: what.mode });
      }
      if (!elsewhere()) void client.invalidateQueries({ queryKey: runsKey(project, id) });
    }
  }, [client, engine, give, id, loop, onRoundGone, project, rounds, settle]);

  /** What the last run by itself was for: one that failed is not tried again until something changes. */
  const tried = useRef<Partial<Record<RunMode, string>>>({});
  // what one workflow asked for says nothing in another, or in the inside of a loop, and nobody waits for it any more
  useEffect(() => {
    setError(null);
    setNotice(null);
    const mine = latest.current;
    return () => {
      for (const what of [mine.full, mine.preview]) if (what?.automatic) give(what);
      tried.current = {};
    };
  }, [id, loop, give]);

  const calm = revision !== null && !unsent && query.isSuccess;
  const waiting = useMemo(
    () => (!document || !graph ? new Set<string>() : waits ? new Set(document.definition.nodes.map((node) => node.id))
      : waitingNodes(document, graph)), [document, graph, waits],
  );
  const shown = selected !== null && runnable.has(selected) && !waiting.has(selected) ? selected : null;
  const seen = shown === null ? undefined : nodeOf(runs.preview, shown);
  const previewed = Boolean(seen && !seen.stale && runs.preview!.sample_rows === sampleRows && runs.preview!.engine === engine
    && (loop !== null || hasRounds(runs.preview!, rounds)));
  const complete = shown === null ? undefined : nodeOf(runs.full, shown);
  const byHand = Boolean(under.preview && !under.preview.automatic);
  const wantsPreview = mode !== "manual" && !collapsed && calm && !byHand && shown !== null && !previewed
    && !(complete?.status === "success" && !complete.stale);
  const previewFor = JSON.stringify([id, loop, rounds, shown, revision, sampleRows, engine, seen?.stale]);
  useEffect(() => {
    if (!wantsPreview || tried.current.preview === previewFor) return;
    const timer = setTimeout(() => {
      tried.current.preview = previewFor;
      void start({ mode: "preview", scope: "until", targets: [shown!] }, true);
    }, DEBOUNCE_MS.preview);
    return () => clearTimeout(timer);
  }, [wantsPreview, previewFor, shown, start]);

  const idle = useMemo(() => (document ? idleNodes(document) : new Set<string>()), [document]);
  const targets = [...runnable].filter((node) => !idle.has(node) && !waiting.has(node));
  const missing = targets.filter((node) => {
    const result = nodeOf(runs.full, node);
    return !result || result.stale;
  });
  const wantsFull = mode === "reactive" && loop === null && calm && missing.length > 0;
  const fullFor = JSON.stringify([id, revision, engine, runs.full?.stale]);
  const all = targets.length + idle.size === document?.definition.nodes.length;
  const targetList = targets.join("\n");
  useEffect(() => {
    if (!wantsFull || tried.current.full === fullFor) return;
    const timer = setTimeout(() => {
      tried.current.full = fullFor;
      void start(all ? { mode: "full", scope: "all", targets: [] }
        : { mode: "full", scope: "selection", targets: targetList.split("\n") }, true);
    }, DEBOUNCE_MS.full);
    return () => clearTimeout(timer);
  }, [wantsFull, fullFor, all, targetList, start]);

  return {
    mode, runs, states, runnable, running: { full: Boolean(under.full), preview: Boolean(under.preview) }, error, notice,
    dismiss: () => {
      setError(null);
      setNotice(null);
    },
    start, cancel,
  };
}

export type Execution = ReturnType<typeof useExecution>;
