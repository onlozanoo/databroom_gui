import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import { getJson, runTask, sendJson } from "./client";
import { useProjectMutation, workflowsKey } from "./projects";
import { useComputerParameters, type Binding, type Parameter, type ParameterType, type ParameterValue, type Scalar } from "./parameters";
import type { UntrustedFunction } from "./review";
import type { Engine, EngineChoice, OwnOperation, ProjectState } from "./types";

/** A Core ``databroom-workflow`` document. Keys this version does not know are kept as they are. */
export interface WorkflowDocument {
  format: "databroom-workflow";
  version: number;
  id: string;
  name: string;
  definition: { nodes: WorkflowNode[]; edges: WorkflowEdge[]; parameters?: Parameter[]; [key: string]: unknown };
  execution?: { engine?: string; [key: string]: unknown };
  presentation?: {
    positions?: Record<string, { x: number; y: number }>;
    groups?: CanvasGroup[];
    annotations?: CanvasAnnotation[];
    viewport?: { x: number; y: number; zoom: number };
    /** How the inside of each loop is drawn. */
    inside?: Record<string, WorkflowDocument["presentation"]>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** A frame around nodes and annotations: it draws, and computes nothing. */
export interface CanvasGroup {
  id: string;
  label?: string;
  /** The name of a color; each theme draws its own. */
  color?: string;
  collapsed?: boolean;
  position?: { x: number; y: number };
  size?: { width: number; height: number };
  nodes?: string[];
  annotations?: string[];
  [key: string]: unknown;
}

/** A sticky note (``note``), a block of Markdown (``markdown``) or the comment of a node (``comment``). */
export interface CanvasAnnotation {
  id: string;
  type: string;
  text?: string;
  color?: string;
  position?: { x: number; y: number };
  size?: { width: number; height: number };
  node?: string;
  [key: string]: unknown;
}

export interface WorkflowNode {
  id: string;
  kind: string;
  config: Record<string, unknown>;
  on_error?: ErrorRule;
  /** Where its result may be kept: auto, memory, disk or off. */
  cache?: string;
  /** It gives this table, kept in a file, instead of computing one: it depends on nothing before it. */
  snapshot?: NodeSnapshot;
  /** What it was made from, and at which version. Without it, what it runs is a copy of its own. */
  component?: NodeComponent;
  /** The values that come from somewhere else, by where they go: a parameter of its operation, or a name in its
   *  expressions. */
  bindings?: Record<string, Binding>;
  [key: string]: unknown;
}

/** What a node can take from somewhere else: parameters, with the types they take, and the names its expressions use. */
export interface NodeBindings {
  /** The types can be those of a collection: ``list<string>``, ``dict<string,float>``. */
  params: { name: string; types: string[] }[];
  names: string[];
}

/** A saved pipeline, a function or a macro of the project a node was made from. */
export interface NodeComponent {
  id: string;
  /** ``pinned``: it stays at the version ``digest``; ``live``: it runs the latest one, and ``digest`` is the last one that
   *  was reviewed. The ``config`` of a live node says what it runs now; the server does not keep it. */
  mode: "pinned" | "live";
  digest?: string;
  name?: string;
}

/** How what a node was made from stands. */
export interface ComponentState {
  name: string | null;
  /** ``changed``: the latest version is not the one of the node or, of a live one, not the last one reviewed. */
  status: "current" | "changed" | "missing" | "unreadable";
  /** Of the latest version. */
  digest: string | null;
  saved_at: string | null;
}

export interface NodeSnapshot {
  /** From the folder of the workflows. */
  path: string;
  sha256: string;
  rows?: number;
  columns?: number;
  taken_at?: string;
  [key: string]: unknown;
}

/** How the snapshot of a node stands now. */
export interface SnapshotState {
  /** The node would give something else now; null: that cannot be told. */
  outdated: boolean | null;
  /** Its file is not there. */
  missing: boolean;
}

/** What to do when a node fails. Core gives the limits: up to 10 retries, and 300 seconds of wait. */
export interface ErrorRule {
  retries?: number;
  wait_seconds?: number;
  /** Its own code can run more than once. */
  safe_to_repeat?: boolean;
  /** What takes the place of its result: its input as it came, or what is connected to its port ``fallback``. */
  fallback?: "input" | "connection";
  [key: string]: unknown;
}

export interface WorkflowEdge {
  id: string;
  from: { node: string; port: string };
  to: { node: string; port: string };
  /** Position among the connections into a variadic input. */
  order?: number;
  [key: string]: unknown;
}

export interface PortSpec {
  name: string;
  type: string;
  required: boolean;
  variadic: boolean;
  min: number;
}

export interface NodePorts {
  inputs: PortSpec[];
  outputs: PortSpec[];
}

/** A problem of the graph, as Core says it (``code`` is ``workflow_<code>``), or that only the project can tell. */
export interface GraphIssue {
  code: string;
  message: string;
  node_id: string | null;
  edge_id: string | null;
  /** The node or the connection inside the loop ``node_id`` that it is about. */
  inside?: string | null;
  inside_edge?: string | null;
  details?: Record<string, unknown>;
}

/** What is known of the inside of a loop, with its own ids. */
export type InnerGraph = Pick<WorkflowGraph, "issues" | "ports" | "untrusted" | "components" | "bindings" | "notices"> & {
  engines?: Record<string, NodeEngine>;
};

export interface WorkflowGraph {
  issues: GraphIssue[];
  /** Of each node whose configuration says them. */
  ports: Record<string, NodePorts>;
  /** The users' code the nodes carry that this computer has not confirmed: it does not run. */
  untrusted: (UntrustedFunction & { node_id: string; inside?: string })[];
  /** Of each node made from something of the project. */
  components?: Record<string, ComponentState>;
  /** Of each node that can take values from somewhere else. */
  bindings?: Record<string, NodeBindings>;
  /** What each parameter of the workflow is worth now. */
  parameters?: ParameterValue[];
  /** What does not stop it, but may not be what was meant. */
  notices?: GraphIssue[];
  /** Of each loop. */
  inside?: Record<string, InnerGraph>;
}

export interface Workflow {
  id: string;
  /** Of the document: an edit of an older one is refused. */
  revision: string;
  document: WorkflowDocument;
  graph: WorkflowGraph;
  /** The engine set for each node (outputs have none); empty when one of them is wrong. */
  engines: Record<string, NodeEngine>;
  history: WorkflowHistory;
}

/** ``level``: where it is set; ``general``: nowhere in the project, so the one in the app's settings applies. */
export interface NodeEngine {
  engine: EngineChoice;
  level: "node" | "loop" | "dataset" | "workflow" | "project" | "general";
}

/** The changes that can be undone and redone while the project is open. */
export interface WorkflowHistory {
  undo: number;
  redo: number;
  /** Whether the next one changes what is computed, or only how it is drawn. */
  undo_changes_results: boolean;
  redo_changes_results: boolean;
}

/** One of the values a node can take out of a table. ``column``: it is of a column. */
export interface Measure {
  name: string;
  types: ParameterType[];
  column: boolean;
}

/** A type of rule and what it is written with. */
export interface RuleType {
  type: string;
  keys: string[];
}

export interface WorkflowCatalog {
  port_types: { name: string; accepts: string[] }[];
  /** Node kinds: those that run an operation list their ``operations``; the others give their ports. */
  nodes: {
    kind: string;
    /** ``params``: the parameters a node of the operation is configured with. */
    operations?: ({ name: string; params: string[] } & NodePorts)[];
    inputs?: PortSpec[];
    outputs?: PortSpec[];
    /** Those of a node that takes values out of a table: one, or the ones it decides or checks with. */
    measures?: Measure[];
    /** The ways a ``switch`` decides in. */
    modes?: string[];
    /** The rules of an ``assert``. */
    checks?: RuleType[];
    /** Where it can be: in the workflow, inside a loop or in both. */
    places?: ("workflow" | "loop")[];
    /** Of a loop: how many rounds it can go up to, and when nothing is said. */
    default_rounds?: number;
    max_rounds?: number;
    /** Of what shows something: the most rows of a table. */
    max_rows?: number;
  }[];
}

/** The answer of a change to the project's workflows: the project state with the workflow. */
type WithWorkflow = ProjectState & { workflow: Workflow };

export const workflowKey = (project: string, id: string) => [...workflowsKey, project, id] as const;

export const fetchWorkflow = (id: string) => getJson<Workflow>(`/workflows/${encodeURIComponent(id)}`);

export function useWorkflow(project: string, id: string | null) {
  return useQuery({
    queryKey: workflowKey(project, id ?? ""),
    queryFn: () => fetchWorkflow(id!),
    enabled: id !== null,
    retry: false,
  });
}

/** What the results and the code of a workflow come from, besides itself: the data, the operations and the parameters of
 *  the project, and the parameters of this computer. */
export function useWorkflowOrigins({ manifest }: Pick<ProjectState, "manifest">): readonly unknown[] {
  const computer = useComputerParameters().data;
  const { datasets, pipelines, operations } = manifest;
  const parameters = (manifest.settings as { parameters?: Parameter[] } | undefined)?.parameters;
  return useMemo(() => [datasets, pipelines, operations, parameters, computer], [datasets, pipelines, operations, parameters, computer]);
}

export function useWorkflowCatalog() {
  return useQuery({
    queryKey: ["workflow-catalog"],
    queryFn: () => getJson<WorkflowCatalog>("/workflow-catalog"),
    staleTime: Infinity,
  });
}

/** What reaches a node: the columns and engine of each connection, or why they cannot be told, and the engine it works
 *  in. */
export interface NodeInputs {
  inputs: { port: string; node: string; columns: { name: string; dtype: string }[] | null; engine: Engine | null }[];
  engine: Engine | null;
  problem: { code: string; message: string; node_id: string | null } | null;
}

/** Of a node inside ``loop``, in the round of each loop that ``rounds`` says. */
export interface Inside {
  loop: string | null;
  rounds: Record<string, Scalar>;
}

/** Asked again when the workflow (``revision``) or the general ``engine`` changes; ``node`` null: nothing to ask. */
export function useNodeInputs(
  project: string, id: string, node: string | null, revision: string, engine: EngineChoice, { loop, rounds }: Inside,
) {
  const about = new URLSearchParams({ engine });
  if (loop !== null) about.set("loop", loop);
  if (Object.keys(rounds).length) about.set("rounds", JSON.stringify(rounds));
  return useQuery({
    queryKey: [...workflowKey(project, id), "inputs", loop, node, rounds, engine, revision],
    queryFn: () => getJson<NodeInputs>(`/workflows/${encodeURIComponent(id)}/nodes/${encodeURIComponent(node!)}/inputs?${about}`),
    enabled: node !== null,
    retry: false,
    // while it is asked again, what was known of the same node
    placeholderData: (previous: NodeInputs | undefined, query) =>
      (query?.queryKey.at(-4) === node && query.queryKey.at(-5) === loop ? previous : undefined),
  });
}

/** How the snapshot of each frozen node stands, asked again when the workflow (``revision``) or the ``datasets`` change. */
export function useSnapshotStates(project: string, id: string, revision: string, datasets: unknown, enabled: boolean) {
  const client = useQueryClient();
  const seen = useRef(datasets);
  useEffect(() => {
    if (seen.current === datasets) return;
    seen.current = datasets;
    void client.invalidateQueries({ queryKey: [...workflowKey(project, id), "snapshots"] });
  }, [client, datasets, id, project]);
  const query = useQuery({
    queryKey: [...workflowKey(project, id), "snapshots", revision],
    queryFn: () => getJson<Record<string, SnapshotState>>(`/workflows/${encodeURIComponent(id)}/snapshots`),
    enabled,
    retry: false,
    placeholderData: (previous: Record<string, SnapshotState> | undefined, last) => (last?.queryKey.at(-3) === id ? previous : undefined),
  });
  return enabled ? query.data : undefined;
}

/** Keep the table a node gives now, with every row. Nothing of the workflow changes: the answer is what to put in it. */
export const takeNodeSnapshot = (id: string, node: string, revision: string, engine: EngineChoice) =>
  runTask<{ snapshot: NodeSnapshot }>(
    "POST", `/workflows/${encodeURIComponent(id)}/nodes/${encodeURIComponent(node)}/snapshot`, { revision, engine },
  );

/** A source with the data of a snapshot of the project: a copy, which does not change with it. */
export const sourceOfSnapshot = (snapshot: string) =>
  sendJson<{ source: string; snapshot: NodeSnapshot }>("POST", "/workflows/snapshots", { snapshot });

/** The problems and ports of a document that is being edited, without saving it. */
export const checkWorkflow = (document: WorkflowDocument) =>
  sendJson<WorkflowGraph>("POST", "/workflows/check", { document });

/** A document with the chain of ``nodes``, which can be inside a ``loop``, as one subpipeline (``node_id``). Nothing is
 *  saved. */
export const collapseNodes = (document: WorkflowDocument, nodes: string[], label: string | undefined, loop: string | null) =>
  sendJson<{ document: WorkflowDocument; node_id: string }>("POST", "/workflows/collapse", { document, nodes, label, loop });

/** What a subpipeline made from a saved pipeline, or from a copy of the steps of a dataset, is configured with. */
export interface SubpipelineSource {
  label: string;
  pipeline: Record<string, unknown>;
  /** The saved pipeline, at the version it has. */
  component?: NodeComponent | null;
  /** Steps that only make sense on the same rows: ``edit_cells``, ``remove_rows``. */
  warnings: { code: string; count: number }[];
}

export const readSubpipeline = (source: { pipeline: string } | { dataset: string }) =>
  sendJson<SubpipelineSource>("POST", "/workflows/subpipelines", source);

/** What a node that runs a function or a macro of the user has. One of the library is copied to the project, whose
 *  ``state`` is given. */
export const readOwnOperation = ({ name, type, scope }: Pick<OwnOperation, "name" | "type" | "scope">) =>
  sendJson<{ label: string; config: Record<string, unknown>; component: NodeComponent | null; state: ProjectState | null }>(
    "POST", "/workflows/operations", { name, type, scope },
  );

/** How a node follows what it was made from; ``embedded``: it does not, it has a copy of its own. */
export type FollowMode = NodeComponent["mode"] | "embedded";

/** A step of a pipeline or a macro. */
export interface CarriedStep {
  function: string;
  kwargs?: Record<string, unknown>;
  comment?: string;
}

export interface StepChange {
  change: "added" | "removed" | "changed";
  before: CarriedStep | null;
  after: CarriedStep | null;
  /** Its position in each version, from 0. */
  before_at: number | null;
  after_at: number | null;
}

type NamesChange = Record<"added" | "removed" | "changed", string[]>;

/** What a node would have at another version of what it was made from. */
export interface ComponentChange {
  config: Record<string, unknown>;
  component: NodeComponent | null;
  /** Those that still have a place in it. */
  bindings?: Record<string, Binding>;
  /** Null: the version it is compared with is not kept. */
  changes: {
    same: boolean;
    steps: StepChange[];
    /** The data it carries, and the fields it asks for, by name. */
    datasets: NamesChange;
    fields: NamesChange;
    /** The datasets it asks to be connected. */
    inputs: Pick<NamesChange, "added" | "removed">;
    /** The lines of both versions of a function, each after " ", "-" or "+". */
    code: string[] | null;
  } | null;
  /** The fields that had a value and are no longer there. */
  dropped: string[];
  /** The problems the node would have; its connections stay. */
  issues: GraphIssue[];
  digest: string;
  saved_at: string | null;
}

/** ``digest``: the version; without it, the latest one or, for a copy, the one the node has. ``loop``: the one the node is
 *  inside. Nothing is changed. */
export const changeComponent = (
  document: WorkflowDocument, node: string, mode: FollowMode, digest: string | undefined, loop: string | null,
) => sendJson<ComponentChange>("POST", "/workflows/component", { document, node, mode, digest: digest ?? null, loop });

/** The versions there are of what a node was made from, the latest first. */
export function useComponentVersions(id: string) {
  return useQuery({
    queryKey: [...workflowsKey, "component", id],
    queryFn: () => getJson<{
      id: string; name: string | null; type: "pipeline" | "function" | "macro" | null;
      versions: { digest: string; saved_at: string | null; current: boolean }[];
    }>(`/workflows/components/${encodeURIComponent(id)}`),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
}

export const putWorkflow = (id: string, document: WorkflowDocument, revision: string) =>
  sendJson<WithWorkflow>("PUT", `/workflows/${encodeURIComponent(id)}`, { document, revision });

export const stepWorkflow = (id: string, way: "undo" | "redo", revision: string) =>
  sendJson<WithWorkflow>("POST", `/workflows/${encodeURIComponent(id)}/${way}`, { revision });

export const useCreateWorkflow = () =>
  useProjectMutation((v: { name: string }) => sendJson<WithWorkflow>("POST", "/workflows", v));
/** Copy a workflow file into the project; nothing in it is run. */
export const useImportWorkflow = () =>
  useProjectMutation((v: { path: string }) => sendJson<WithWorkflow>("POST", "/workflows/import", v));
export const useRemoveWorkflow = () =>
  useProjectMutation((v: { id: string }) =>
    sendJson<ProjectState>("DELETE", `/workflows/${encodeURIComponent(v.id)}`),
  );
/** ``pinned``: the names of what the workflow followed, which stays in the file at the version it has now. ``inherited``:
 *  the parameters whose value came from the project or this computer, which the file has now as its own. */
export const exportWorkflow = (v: { id: string; folder: string; name: string; overwrite: boolean }) =>
  sendJson<{ written: string; pinned?: string[]; inherited?: string[] }>("POST", `/workflows/${encodeURIComponent(v.id)}/export`, {
    folder: v.folder,
    name: v.name,
    overwrite: v.overwrite,
  });
