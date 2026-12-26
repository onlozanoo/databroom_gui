/**
 * The workflow routes of the fake server. The graph check is a small stand-in for Core's: ports of the catalog below,
 * missing inputs, a taken input and cycles.
 */
import type { CheckResult, RunMode, RunRecord, RunRequest, WorkflowRun } from "../api/workflowRuns";
import type {
  ComponentChange, ComponentState, FollowMode, GraphIssue, NodeEngine, NodeSnapshot, SnapshotState, SubpipelineSource,
  Workflow, WorkflowCatalog, WorkflowDocument, WorkflowGraph,
} from "../api/workflows";
import type { DatasetLink } from "../api/published";
import type { DataSource, DatasetEntry, Engine, EngineChoice, OwnOperation, ProjectState } from "../api/types";
import type { NewDataset } from "../api/published";
import type { Parameter } from "../api/parameters";
import { noBundles, receivedWorkflow, type FakeBundles } from "./fakeBundles";
import { codeIn, noCode, orderIn, type CodeBody, type FakeCode } from "./fakeCode";
import { checkedRun, DECISION_NODES, omissions, portsIn } from "./fakeDecisions";
import {
  insideOfLoop, insides, LOOP_NODES, loopsIn, portOfInput, portsOfLoop, ranLoop, roundValues, withRound, type FakeRounds,
} from "./fakeLoops";
import { lackingIn, MEASURES, takesOf, usedIn, valueIssues, valuesIn, worthOf } from "./fakeParameters";
import { NODE_PARAMS } from "./workflowOperations";

const port = (name: string, extra: Partial<{ variadic: boolean; min: number }> = {}) =>
  ({ name, type: "dataset", required: true, variadic: false, min: 1, ...extra });
const step = (name: string, inputs = [port("input")]) =>
  ({ name, inputs, outputs: [port("result")], params: NODE_PARAMS[name] ?? [] });

export const WORKFLOW_CATALOG: WorkflowCatalog = {
  port_types: [{ name: "dataset", accepts: ["dataset"] }],
  nodes: [
    { kind: "source", inputs: [], outputs: [port("dataset")] },
    {
      kind: "operation",
      operations: [
        step("filter_rows"), step("sort_rows"), step("drop_columns"), step("handle_missing"), step("rename_columns"),
      ],
    },
    {
      kind: "combine",
      operations: [step("join", [port("left"), port("right")]), step("concat", [port("inputs", { variadic: true, min: 2 })])],
    },
    { kind: "validation", operations: [step("validate"), step("reconcile", [port("left"), port("right")])] },
    { kind: "custom", inputs: [port("input")], outputs: [port("result")] },
    { kind: "subpipeline", inputs: [port("input")], outputs: [port("result")] },
    {
      kind: "value", inputs: [port("input")], outputs: [{ ...port("value"), type: "float" }],
      measures: MEASURES.map((item) => ({ ...item, types: [...item.types] })),
    },
    ...DECISION_NODES,
    ...LOOP_NODES,
    { kind: "output", inputs: [port("input")], outputs: [] },
  ],
};

export function emptyWorkflow(id: string, name: string): WorkflowDocument {
  return {
    format: "databroom-workflow", version: 1, id, name, definition: { parameters: [], nodes: [], edges: [] },
    presentation: { positions: {} },
  };
}

function check(document: WorkflowDocument, untrusted: Server["untrusted"]): WorkflowGraph {
  const { nodes, edges } = document.definition;
  const issues: GraphIssue[] = [];
  const issue = (code: string, node_id: string | null, edge_id: string | null = null) =>
    issues.push({ code: `workflow_${code}`, message: `${code} '${node_id}'`, node_id, edge_id });
  const inputs = (id: string) => {
    const node = nodes.find((item) => item.id === id)!;
    const kind = WORKFLOW_CATALOG.nodes.find((item) => item.kind === node.kind)!;
    const ofLoop = portsOfLoop(node)?.inputs;
    if (ofLoop) return ofLoop;
    const own = [...(kind.operations?.find((item) => item.name === node.config.operation)?.inputs ?? kind.inputs ?? []), ...portsIn(node)];
    return node.on_error?.fallback === "connection" ? [...own, port("fallback")] : own;
  };
  for (const [index, edge] of edges.entries()) {
    const taken = edges.slice(0, index).some((other) => other.to.node === edge.to.node && other.to.port === edge.to.port);
    if (taken && !inputs(edge.to.node).find((item) => item.name === edge.to.port)?.variadic) {
      issue("port_in_use", edge.to.node, edge.id);
    }
  }
  for (const node of nodes) {
    // the one value Core is made to find wrong: an expression that ends in ">"
    const where = (node.config.kwargs as { where?: unknown } | undefined)?.where;
    if (typeof where === "string" && where.trim().endsWith(">")) {
      issues.push({
        code: "workflow_invalid_config",
        message: `Node '${node.id}': Invalid parameter 'where' for filter_rows: Syntax error in expression '${where}'`,
        node_id: node.id,
        edge_id: null,
      });
    }
    for (const item of inputs(node.id)) {
      if (edges.filter((edge) => edge.to.node === node.id && edge.to.port === item.name).length < item.min) {
        issue("missing_input", node.id);
      }
    }
    const reached = new Set<string>();
    const from = (id: string) => edges.filter((edge) => edge.from.node === id).forEach((edge) => {
      if (!reached.has(edge.to.node)) {
        reached.add(edge.to.node);
        from(edge.to.node);
      }
    });
    from(node.id);
    if (reached.has(node.id)) issue("cycle", node.id);
  }
  const code = nodes.flatMap((node) => {
    const source = (node.config.kwargs as { source?: unknown } | undefined)?.source;
    const found = node.kind === "custom" && typeof source === "string" ? untrusted(source) : null;
    return found ? [{ ...found, node_id: node.id }] : [];
  });
  const bindings = Object.fromEntries(nodes.flatMap((node) => {
    const takes = takesOf(node);
    return takes ? [[node.id, takes]] : [];
  }));
  const inner = insides(document, (view) => check(view, untrusted));
  return { issues: [...issues, ...valueIssues(document), ...inner.issues], ports: {}, untrusted: code, bindings, inside: inner.inside };
}

export interface FakeWorkflows {
  /** Documents by workflow id, listed in the project's manifest. */
  documents: Record<string, WorkflowDocument>;
  /** Answer the next changes of a workflow with this error code. */
  refuse: string | null;
  /** Workflow files written (full paths). */
  exported: string[];
  /** Files that can be imported: path -> document. */
  files: Record<string, WorkflowDocument>;
  /** The columns of each dataset; a step gives the columns of its first input. */
  columns: Record<string, string[]>;
  /** The engine of each dataset (pandas without one). */
  engines: Record<string, "pandas" | "polars">;
  /** What a subpipeline made from ``pipeline:<id>`` or ``dataset:<id>`` is; without it, there are no steps. */
  subpipelines: Record<string, SubpipelineSource>;
  /** How the rounds of each loop go. */
  rounds: Record<string, FakeRounds>;
  /** The runs kept, by workflow and mode (``inside``: of a round of a loop), each with the document it ran. */
  runs: Record<string, Partial<Record<RunMode | "inside", { run: WorkflowRun; document: WorkflowDocument }>>>;
  /** The record of the complete runs, the newest first. */
  history: Record<string, RunRecord[]>;
  /** The nodes that fail, with their message. */
  failing: Record<string, string>;
  /** The output each decision chooses, over its first one; and what the rules of each ``assert`` give. */
  chosen: Record<string, string>;
  checks: Record<string, CheckResult[]>;
  /** What can be a mistake without being one, of any workflow. */
  notices: GraphIssue[];
  /** The type of a column, over ``object``. */
  dtypes: Record<string, string>;
  /** The nodes whose rows are not kept, unless the run was asked for them. */
  lost: string[];
  /** Those whose rows left after the run. */
  gone: string[];
  /** What is waited for before a run answers, and the error it answers with. */
  holdRun: ((body: RunRequest) => Promise<void>) | null;
  refuseRun: ((body: RunRequest) => { code: string; details?: Record<string, unknown> } | null) | null;
  /** Result files written (full paths). */
  published: string[];
  /** How the snapshots of the nodes stand, over being up to date. */
  snapshots: Record<string, Partial<SnapshotState>>;
  /** How the datasets linked to a workflow stand, by id, over being up to date. */
  links: Record<string, Partial<DatasetLink>>;
  /** Answer what is asked of datasets made from a workflow with this error. */
  refuseDatasets: { code: string; status: number; details?: Record<string, unknown> } | null;
  /** Problems only the project can tell, of any workflow. */
  issues: GraphIssue[];
  /** Answer the next snapshots with this error. */
  refuseSnapshot: { code: string; message: string } | null;
  /** What nodes are made from, by id: its versions, the latest first. ``gone``: the project has only the earlier ones. */
  components: Record<string, { name: string; gone?: boolean; versions: FakeVersion[] }>;
  /** What the code of the workflows is like. */
  code: FakeCode;
  bundles: FakeBundles;
}

export interface FakeVersion {
  digest: string;
  saved_at: string;
  /** What a node with it runs. */
  config: Record<string, unknown>;
  /** What the server says of changing to it, over nothing being different. */
  change?: Partial<ComponentChange>;
}

/** The snapshot number ``taken`` of a workflow. */
export const fakeSnapshot = (taken: number): NodeSnapshot => ({
  path: `snapshots/${taken}.parquet`, file_type: "parquet", sha256: String(taken).padStart(64, "0"), rows: 1250, columns: 3,
  taken_at: `2026-12-23T10:0${taken}:00+00:00`, origin: { fingerprint: "f", run_id: "run_1" },
});

export const noWorkflows = (): FakeWorkflows => ({
  documents: {}, refuse: null, exported: [], files: {}, columns: {}, engines: {}, subpipelines: {},
  rounds: {}, runs: {}, history: {}, failing: {}, chosen: {}, checks: {}, notices: [], dtypes: {}, lost: [], gone: [], holdRun: null, refuseRun: null, published: [], snapshots: {}, links: {},
  refuseDatasets: null, issues: [], refuseSnapshot: null, components: {}, code: noCode(), bundles: noBundles(),
});

interface Server {
  json: (body: unknown, status?: number) => Response;
  fail: (code: string, status?: number, details?: unknown) => Response;
  project: () => ProjectState | null;
  /** The parameters of the project and those of the computer. */
  parameters: () => [Parameter[], Parameter[]];
  /** One of the user's operations, and what a step that runs it has; ``state``: of the project, when it was copied from the library. */
  operation: (name: string, type: OwnOperation["type"], scope: OwnOperation["scope"]) =>
    { title: string; config: Record<string, unknown>; state: ProjectState | null } | null;
  /** The function in ``source``, when this computer has not confirmed it. */
  untrusted: (source: string) => Omit<WorkflowGraph["untrusted"][0], "node_id"> | null;
  /** The project with its workflows changed; marked unsaved. */
  list: (entries: NonNullable<ProjectState["manifest"]["workflows"]>) => ProjectState;
  /** The project with one more dataset; marked unsaved. */
  addDataset: (name: string, source: DataSource) => DatasetEntry;
  /** The language of a script, and how a file with ``text`` is written: the answer has its path. */
  language: (id: string) => { label: string; extension: string; notebook?: boolean };
  writeNotebook: (body: { name: string; folder?: string; overwrite?: boolean }, text: string) => Response;
}

export function workflowRoutes(state: FakeWorkflows, server: Server) {
  let made = 0;
  let taken = 0;
  /** The latest version of what a node was made from. */
  const latest = (id: string) => (state.components[id]?.gone ? undefined : state.components[id]?.versions[0]);
  const componentsOf = (document: WorkflowDocument): Record<string, ComponentState> => Object.fromEntries(
    document.definition.nodes.flatMap(({ id, component }) => {
      if (!component) return [];
      const now = latest(component.id);
      const status = !now ? "missing" : now.digest === component.digest ? "current" : "changed";
      return [[id, {
        name: state.components[component.id]?.name ?? null, status, digest: now?.digest ?? null, saved_at: now?.saved_at ?? null,
      }]];
    }),
  );
  /** The live nodes say what they run now. */
  const shown = (document: WorkflowDocument): WorkflowDocument => ({
    ...document,
    definition: {
      ...document.definition,
      nodes: document.definition.nodes.map((node) => (node.component?.mode === "live"
        ? { ...node, config: latest(node.component.id)?.config ?? {} } : node)),
    },
  });
  const checked = (document: WorkflowDocument): WorkflowGraph =>
    ({
      ...check(document, server.untrusted), components: componentsOf(document), notices: state.notices,
      parameters: worthOf(document, ...server.parameters()),
    });
  const change = (document: WorkflowDocument, id: string, mode: FollowMode, digest: string | null) => {
    const { component, config } = document.definition.nodes.find((node) => node.id === id)!;
    if (!component) return server.fail("not_component", 409);
    const made = state.components[component.id];
    const own = component.mode === "pinned" ? { digest: component.digest!, saved_at: null, config, change: {} } : undefined;
    const wanted = mode === "embedded" && own ? own.digest : digest;
    const version = mode === "live" || !wanted ? latest(component.id)
      : made?.versions.find((item) => item.digest === wanted) ?? (own?.digest === wanted ? own : undefined);
    if (!version) return server.fail("version_not_found", 404);
    const none = { added: [], removed: [], changed: [] };
    return server.json({
      config: version.config,
      component: mode === "embedded" ? null
        : { id: component.id, mode, digest: version.digest, name: component.name ?? made?.name },
      changes: { same: version.digest === component.digest, steps: [], datasets: none, fields: none, inputs: none, code: null },
      dropped: [], issues: [], digest: version.digest, saved_at: version.saved_at, ...version.change,
    } satisfies ComponentChange);
  };
  const revisions: Record<string, number> = {};
  const stacks: Record<"undo" | "redo", Record<string, WorkflowDocument[]>> = { undo: {}, redo: {} };
  const entry = (id: string, name: string) => ({ id, name, path: `workflows/${id}.json`, updated_at: "2026-12-22T00:00:00Z" });
  const listed = () => server.project()?.manifest.workflows ?? [];
  const described = (id: string): Workflow => ({
    id, revision: `r${revisions[id] ?? 0}`, document: shown(state.documents[id]),
    graph: { ...checked(state.documents[id]), issues: [...checked(state.documents[id]).issues, ...state.issues] },
    engines: enginesOf(state.documents[id]),
    history: {
      undo: stacks.undo[id]?.length ?? 0,
      redo: stacks.redo[id]?.length ?? 0,
      undo_changes_results: changes(stacks.undo[id]?.at(-1), state.documents[id]),
      redo_changes_results: changes(stacks.redo[id]?.at(-1), state.documents[id]),
    },
  });
  const changes = (one: WorkflowDocument | undefined, other: WorkflowDocument) =>
    Boolean(one) && JSON.stringify(one!.definition) !== JSON.stringify(other.definition);
  const drawn = (document: WorkflowDocument) =>
    JSON.stringify({ ...document, presentation: { ...document.presentation, viewport: undefined } });
  const set = (id: string, document: WorkflowDocument) => {
    state.documents[id] = document;
    revisions[id] = (revisions[id] ?? 0) + 1;
    return server.json({ ...server.list(listed()), workflow: described(id) });
  };
  const add = (document: WorkflowDocument) => {
    state.documents[document.id] = document;
    const project = server.list([...listed(), entry(document.id, document.name)]);
    return server.json({ ...project, workflow: described(document.id) });
  };
  /** ``ids``, which follow each other in the list of nodes, as one node. */
  const collapsed = (document: WorkflowDocument, ids: string[], label?: string) => {
    const { nodes, edges } = document.definition;
    const last = ids.at(-1)!;
    if (ids.some((id) => ["source", "output"].includes(nodes.find((node) => node.id === id)!.kind))) {
      return server.fail("workflow_not_linear", 422);
    }
    const steps = ids.map((id) => nodes.find((node) => node.id === id)!.config)
      .map(({ operation, kwargs }) => ({ function: operation, kwargs }));
    const node = { id: "n_sub", kind: "subpipeline", ...(label ? { label } : {}), config: { pipeline: { version: 2, steps } } };
    const swap = (list?: string[]) =>
      list?.some((id) => ids.includes(id)) ? [...list.filter((id) => !ids.includes(id)), node.id] : list;
    return server.json({
      node_id: node.id,
      document: {
        ...document,
        definition: {
          ...document.definition,
          nodes: [...nodes.filter((item) => !ids.includes(item.id)), node],
          edges: edges.filter((edge) => !(ids.includes(edge.from.node) && ids.includes(edge.to.node))).map((edge) => ({
            ...edge,
            from: edge.from.node === last ? { node: node.id, port: "result" } : edge.from,
            to: ids.includes(edge.to.node) ? { node: node.id, port: "input" } : edge.to,
          })),
        },
        presentation: {
          ...document.presentation,
          groups: document.presentation?.groups?.map((group) => ({ ...group, nodes: swap(group.nodes) })),
        },
      },
    });
  };
  const columnsOf = (document: WorkflowDocument, id: string): string[] | null => {
    const node = document.definition.nodes.find((item) => item.id === id);
    if (node?.kind === "source") return state.columns[String(node.config.source)] ?? null;
    if (node?.kind === "loop_input") { // what reaches the loop it is in
      const outer = state.documents[document.id];
      const loop = loopsIn(outer).find((item) => insideOfLoop(outer, item.id)!.definition.nodes.some((inner) => inner.id === id))!;
      const into = outer.definition.edges.find((edge) => edge.to.node === loop.id && edge.to.port === portOfInput(node, loop));
      return into ? columnsOf(outer, into.from.node) : null;
    }
    const edge = document.definition.edges.find((item) => item.to.node === id);
    return edge ? columnsOf(document, edge.from.node) : null;
  };
  const setIn = (value: unknown) => (value && value !== "inherit" ? value as EngineChoice : null);
  const enginesOf = (document: WorkflowDocument): Workflow["engines"] => Object.fromEntries(
    document.definition.nodes.filter((node) => node.kind !== "output").map((node) => {
      const levels: [NodeEngine["level"], unknown][] = [
        ["node", node.config.engine], ["dataset", node.kind === "source" ? state.engines[String(node.config.source)] : null],
        ["workflow", document.execution?.engine],
        ["project", (server.project()?.manifest.settings as { engine?: string } | undefined)?.engine],
      ];
      const [level, engine] = levels.find(([, value]) => setIn(value)) ?? ["general", "auto"];
      return [node.id, { engine: engine as EngineChoice, level }];
    }),
  );
  /** The engine a node works in: the one set for it or that of its first input. */
  const worksIn = (document: WorkflowDocument, id: string): Engine | null => {
    const set = enginesOf(document)[id]?.engine;
    if (set && set !== "auto") return set;
    const edge = document.definition.edges.find((item) => item.to.node === id);
    return edge ? worksIn(document, edge.from.node) : "pandas";
  };
  const nodeInputs = (document: WorkflowDocument, id: string) => ({
    inputs: document.definition.edges.filter((edge) => edge.to.node === id).map((edge) => ({
      port: edge.to.port,
      node: edge.from.node,
      columns: columnsOf(document, edge.from.node)?.map((name) => ({ name, dtype: state.dtypes[name] ?? "object" })) ?? null,
      engine: worksIn(document, edge.from.node),
    })),
    engine: worksIn(document, id),
    problem: null,
  });
  const around = (document: WorkflowDocument, ids: string[], way: "before" | "after"): Set<string> => {
    const found = new Set(ids);
    const frozen = document.definition.nodes.filter((node) => node.snapshot).map((node) => node.id);
    const values = document.definition.nodes.flatMap((node) => Object.entries(node.bindings ?? {}).flatMap(([port, source]) =>
      ("node" in source ? [{ from: { node: source.node, port: "value" }, to: { node: node.id, port } }] : [])));
    for (let grown = true; grown;) {
      grown = false;
      for (const { from, to } of [...document.definition.edges, ...values].filter((edge) => !frozen.includes(edge.to.node))) {
        const [near, next] = way === "before" ? [to.node, from.node] : [from.node, to.node];
        if (found.has(near) && !found.has(next)) grown = Boolean(found.add(next));
      }
    }
    return found;
  };
  let ran = 0;
  /** What is run: the workflow, or a round of the loop that is looked inside. */
  const seen = (id: string, body: RunRequest) => {
    const document = state.documents[id];
    const loop = loopsIn(document).find((node) => node.id === body.loop);
    if (!loop) return { document, loop: null };
    const values = roundValues(loop, state.rounds[loop.id]);
    const value = body.rounds && loop.id in body.rounds ? body.rounds[loop.id] : values[0];
    const told = { node: loop.id, number: values.indexOf(value) + 1, value, total: values.length, values };
    return { document: withRound(insideOfLoop(document, loop.id)!, loop, value), loop: told };
  };
  const runNow = (id: string, body: RunRequest): WorkflowRun => {
    const { document, loop } = seen(id, body);
    const { nodes } = document.definition;
    const asked = body.scope === "all" ? nodes.map((node) => node.id)
      : body.scope === "branch" ? [...around(document, body.targets, "after")] : body.targets;
    const planned = around(document, asked, "before");
    const preview = body.mode === "preview";
    const { omitted, told } = omissions(document, state.chosen);
    /** A preview shows the step it is asked for, whatever the decisions choose. */
    const skipped = (node: string) => Boolean(omitted[node]) && !(preview && around(document, body.targets, "before").has(node));
    const stopped = Object.keys(state.checks).filter((node) => checkedRun(state.checks[node], preview).status === "failed");
    const wrong = [...Object.keys(state.failing), ...stopped].filter((node) => planned.has(node) && !skipped(node));
    const ruleOf = (node: string) => nodes.find((item) => item.id === node)?.on_error?.fallback;
    const failing = wrong.filter((node) => !ruleOf(node));
    /** What is used in the place of a node that fails. */
    const instead = (node: string) => {
      const into = document.definition.edges.filter((edge) => edge.to.node === node);
      const from = ruleOf(node) === "connection" ? into.find((edge) => edge.to.port === "fallback") : into[0];
      return wrong.includes(node) && from ? { kind: ruleOf(node)!, node: from.from.node } : null;
    };
    const lost = around(document, failing, "after");
    const worth = worthOf(document, ...server.parameters(), body.parameters);
    const asOutput = nodes.filter((node) => node.kind === "output" && planned.has(node.id) && !lost.has(node.id));
    const outputs = asOutput.filter((node) => !skipped(node.id));
    const named = (list: typeof nodes) => Object.fromEntries(list.map((node) => [node.id, String(node.config.name)]));
    const partial = document.execution?.error_policy === "fail_branch" && outputs.length > 0;
    const run: WorkflowRun = {
      run_id: `run_${++ran}`, mode: body.mode, scope: body.scope, targets: body.targets, 
      status: !failing.length ? "success" : partial ? "partial" : "failed",
      seconds: 0.5, started_at: `2026-12-23T10:00:${String(ran).padStart(2, "0")}+00:00`, revision: body.revision,
      sample_rows: body.sample_rows, engine: body.engine, stale: false,
      outputs: failing.length && !partial ? {} : named(outputs),
      skipped_outputs: named(asOutput.filter((node) => skipped(node.id))),
      parameters: usedIn(worth), loop,
      nodes: nodes.filter((node) => planned.has(node.id)).map((node) => {
        const failed = failing.includes(node.id);
        const out = skipped(node.id);
        const good = !lost.has(node.id) && !out;
        return {
          node_id: node.id, status: out ? "skipped" : good ? "success" : failed ? "failed" : "blocked", rows: good ? (preview ? 2 : 250) : null,
          columns: null, sample: good && preview, approximate: good && preview && node.kind === "combine", cached: false, cached_in: null,
          values: valuesIn(node, worth), ...(node.kind === "value" && good ? { value: 42 } : {}),
          kept: !good ? null : node.kind === "output" || body.targets.includes(node.id) ? "result"
            : state.lost.includes(node.id) ? null : "memory",
          engine: good ? "pandas" : null, conversions: [], seconds: 0.1, code: failed ? "workflow_execution_failed" : null,
          message: failed ? state.failing[node.id] : null, stale: false, omitted_by: omitted[node.id] ?? null,
          failures: node.id in state.failing && wrong.includes(node.id) ? [{ message: state.failing[node.id], type: "ValueError", seconds: 0.1 }] : [],
          fallback: instead(node.id),
          snapshot: node.snapshot ? { path: node.snapshot.path, sha256: node.snapshot.sha256, taken_at: node.snapshot.taken_at! } : null,
          component: !node.component ? null : {
            id: node.component.id, name: node.component.name ?? null, mode: node.component.mode,
            digest: node.component.mode === "live" ? latest(node.component.id)?.digest ?? "" : node.component.digest!,
          },
          ...(good ? told(node) : {}), ...(out ? {} : checkedRun(state.checks[node.id], preview)),
          ...(good && node.kind === "for_each" && !node.snapshot ? ranLoop(node, state.rounds[node.id], preview, body.rounds?.[node.id]) : {}),
          ...(good && node.kind === "show" ? {
            rows: null, kept: null,
            shown: { text: String(node.config.text ?? "") || null, table: node.config.rows ? { columns: ["amount"], rows: [[1], [null]], total: 250 } : null },
          } : {}),
          ...(good && node.kind === "collection" ? { rows: null, kept: null, value: 42 } : {}),
        };
      }),
    };
    if (run.nodes.some((node) => node.status === "failed")) run.status = run.status === "partial" ? "partial" : "failed";
    else if (run.nodes.some((node) => node.rounds?.ran.some((round) => round.status === "failed"))) run.status = "partial";
    (state.runs[id] ??= {})[loop ? "inside" : body.mode] = { run, document };
    if (!preview && !loop) {
      (state.history[id] ??= []).unshift({
        ...run, nodes: run.nodes.map(({ rounds, ...node }) => {
          const failed = rounds?.ran.filter((round) => round.status === "failed").length ?? 0;
          return { ...node, ...(rounds ? { rounds: { total: rounds.total, done: rounds.ran.length - failed, failed } } : {}) };
        }), automatic: body.automatic, artifacts: [],
        sources: { s: { files: [{ path: "C:\\data\\ventas.csv", bytes: 2048, modified: null }], steps: 0 } },
      });
    }
    return run;
  };
  const kept = (id: string) => Object.values(state.runs[id] ?? {}).map(({ run, document }) => {
    const now = run.loop ? insideOfLoop(state.documents[id], run.loop.node) : state.documents[id];
    if (!now) return { ...run, stale: true, nodes: run.nodes.map((node) => ({ ...node, stale: true })) };
    const config = (doc: WorkflowDocument, node: string) => {
      const found = doc.definition.nodes.find((item) => item.id === node);
      return JSON.stringify([found?.config, found?.snapshot]);
    };
    const other = ({ component }: WorkflowRun["nodes"][0]) =>
      component?.mode === "live" && latest(component.id)?.digest !== component.digest;
    const variable = run.loop ? { [String(loopsIn(state.documents[id]).find((node) => node.id === run.loop!.node)?.config.variable)]: run.loop.value } : {};
    const worth = worthOf(now, ...server.parameters(), { ...variable, ...Object.fromEntries(
      (run.parameters ?? []).filter((item) => item.level === "run").map((item) => [item.id, item.value])) });
    const revalued = (id: string) => {
      const node = now.definition.nodes.find((item) => item.id === id);
      return JSON.stringify(run.nodes.find((item) => item.node_id === id)?.values ?? {})
        !== JSON.stringify(node && !lackingIn([node], worth) ? valuesIn(node, worth) : {});
    };
    const changed = run.nodes.filter((node) => other(node) || revalued(node.node_id) || config(document, node.node_id) !== config(now, node.node_id));
    const old = around(document, changed.map((node) => node.node_id), "after");
    return { ...run, stale: old.size > 0, nodes: run.nodes.map((node) => ({ ...node, stale: old.has(node.node_id) })) };
  });
  const results = (id: string, method: string, rest: string, body: RunRequest, query: URLSearchParams) => {
    if (rest === "runs") return server.json(kept(id));
    if (rest === "history") {
      if (method === "DELETE") state.history[id] = [];
      return server.json(state.history[id] ?? []);
    }
    if (rest === "progress") return server.json({ full: null, preview: null });
    if (rest === "run") {
      const answer = () => {
        const { document } = seen(id, body);
        const wanted = document.definition.nodes.filter((node) => body.scope === "all"
          || around(document, body.targets, "before").has(node.id));
        const refused = state.refuseRun?.(body)
          ?? (lackingIn(wanted, worthOf(document, ...server.parameters(), body.parameters)) ? { code: "workflow_missing_parameter" } : null);
        return refused ? server.fail(refused.code, 409, refused.details) : server.json(runNow(id, body));
      };
      return state.holdRun ? state.holdRun(body).then(answer) : answer();
    }
    const [, runId, what] = rest.split("/");
    const run = kept(id).find((item) => item.run_id === runId);
    if (!run) return server.fail("run_not_found", 404);
    if (what === "publish" && method === "POST") {
      const { targets, overwrite, allow_partial: partial } = body as unknown as {
        targets: Record<string, Record<string, string>>; overwrite: boolean; allow_partial: boolean;
      };
      if (run.status === "partial" && !partial) return server.fail("run_partial", 409);
      const written = Object.fromEntries(Object.entries(targets).map(([node, to]) => [node, `${to.folder}\\${to.name}.${to.format}`]));
      if (!overwrite && Object.values(written).some((path) => state.published.includes(path))) {
        return server.fail("workflow_file_exists", 409);
      }
      state.published.push(...Object.values(written));
      state.history[id].find((item) => item.run_id === runId)?.artifacts.push(
        ...Object.entries(written).map(([node, path]) => ({ node_id: node, name: node, path, written_at: "2026-12-23T10:01:00+00:00" })),
      );
      return server.json({ written });
    }
    if (what === "datasets" && method === "POST") {
      const { datasets, allow_partial: partial } = body as unknown as { datasets: NewDataset[]; allow_partial: boolean };
      if (run.status === "partial" && !partial) return server.fail("run_partial", 409);
      if (state.refuseDatasets) return server.fail(state.refuseDatasets.code, state.refuseDatasets.status, state.refuseDatasets.details);
      const made = datasets.map(({ node, name, linked }) => {
        const path = `datasets/${linked ? "published/" : ""}${name}${linked ? "_0123456789ab" : ""}.parquet`;
        const dataset = server.addDataset(name, {
          path, storage: "copied", file_type: "parquet",
          ...(linked ? { published: { workflow: id, node, published_at: "2026-12-23T10:01:00+00:00" } } : {}),
        });
        state.history[id].find((item) => item.run_id === runId)?.artifacts.push({
          node_id: node, name: dataset.name, path, written_at: "2026-12-23T10:01:00+00:00", dataset: { id: dataset.id, linked },
        });
        return dataset.id;
      });
      return server.json({ ...server.project(), published: made });
    }
    const node = run.nodes.find((item) => item.node_id === query.get("node"))!;
    if (what === "failing-rows") {
      const check = node.checks!.find((item) => item.check === Number(query.get("check")) && item.columns === query.get("columns"))!;
      const from = Number(query.get("offset"));
      return server.json({
        columns: [{ name: "amount", dtype: "int64" }], total: check.n_failed, offset: from, sample: node.sample,
        rows: Array.from({ length: Math.min(Number(query.get("limit")), check.n_failed! - from) }, (_, index) => [`fails ${from + index}`]),
      });
    }
    if (state.gone.includes(node.node_id)) return server.fail("workflow_not_kept", 409);
    const [port, round] = [query.get("port"), query.get("round")];
    const ofRound = node.rounds?.ran.find((item) => item.number === Number(round));
    const total = (port && round !== null ? ofRound?.rows[port] : port ? node.outputs?.[port]?.rows : node.rows) ?? 0;
    const table = [run.run_id, node.node_id, ...(port ? [port] : []), ...(round === null ? [] : [`round ${round}`])].join(" ");
    if (what === "profile") {
      return server.json({
        rows: total, total_columns: 1, missing: 0, missing_percent: 0, duplicate_rows: 0, memory_bytes: 2048, sample: node.sample,
        columns: [{
          name: "amount", dtype: "int64", category: "integer", missing: 0, missing_percent: 0, unique: total, min: 0,
          max: total - 1, mean: 1, top: [],
        }],
      });
    }
    const offset = Number(query.get("offset"));
    const count = Math.min(Number(query.get("limit")), total - offset);
    return server.json({
      columns: [{ name: "amount", dtype: "int64" }], total, offset, sample: node.sample,
      rows: Array.from({ length: count }, (_, index) => [`${table} ${offset + index}`]),
    });
  };
  return (method: string, path: string, body: Record<string, any>, query = ""): Response | Promise<Response> | null => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (path === "/api/workflow-catalog") return server.json(WORKFLOW_CATALOG);
    if (path === "/api/workflows/check") return server.json(checked(body.document));
    if (path === "/api/workflows" && method === "POST") return add(emptyWorkflow(`wf_${++made}`, body.name));
    if (path === "/api/workflows/subpipelines") {
      const made = state.subpipelines[body.pipeline ? `pipeline:${body.pipeline}` : `dataset:${body.dataset}`];
      return made ? server.json(made) : server.fail("no_steps", 422);
    }
    if (path === "/api/workflows/operations") {
      const found = server.operation(body.name, body.type, body.scope);
      if (!found) return server.fail("not_found", 404);
      const id = `op_${body.name}`;
      const digest = `${body.name}-1`;
      state.components[id] ??= { name: found.title, versions: [{ digest, saved_at: "2026-12-23T10:00:00Z", config: found.config }] };
      const component = { id, mode: "pinned", digest: state.components[id].versions[0].digest, name: found.title };
      return server.json({ label: found.title, config: found.config, component, state: found.state });
    }
    const versions = path.match(/^\/api\/workflows\/components\/([^/]+)$/);
    if (versions) {
      const made = state.components[versions[1]];
      return made ? server.json({
        id: versions[1], name: made.gone ? null : made.name, type: "pipeline",
        versions: made.versions.map(({ digest, saved_at }, index) => ({ digest, saved_at, current: index === 0 && !made.gone })),
      }) : server.fail("component_missing", 404);
    }
    if (path === "/api/workflows/order") {
      const { issues } = checked(body.document);
      const cycle = issues.find((issue) => issue.code === "workflow_cycle");
      return cycle ? server.json({ detail: cycle }, 422)
        : server.json(orderIn(body.document, { scope: body.scope ?? "all", targets: body.targets ?? [] }));
    }
    const written = path.match(/^\/api\/workflows\/([^/]+)\/(code|notebook)$/);
    if (written) {
      const asked = body as CodeBody;
      state.code.asked.push(asked);
      if (asked.revision !== described(written[1]).revision) return server.fail("revision_conflict", 409);
      const refused = state.code.refuse?.(asked);
      if (refused) return server.fail(refused.code, refused.status ?? 409, refused.details);
      const { label, extension, notebook } = server.language(asked.language);
      if (written[2] === "notebook" && !notebook) return server.fail("notebook_unavailable");
      const made = codeIn(shown(state.documents[written[1]]), written[1], asked, state.code, state.code.asked.length, { label, extension });
      return written[2] === "code" ? server.json(made)
        : server.writeNotebook(body as { name: string }, JSON.stringify({ language: asked.language, scope: asked.scope, targets: asked.targets }));
    }
    if (path === "/api/workflows/component") return change(body.document, body.node, body.mode, body.digest);
    if (path === "/api/workflows/collapse") return collapsed(body.document, body.nodes, body.label);
    if (path === "/api/workflows/inspect") {
      const file = state.files[body.path];
      return file ? server.json(receivedWorkflow(file, state.bundles.received[body.path])) : server.fail("not_found", 404);
    }
    if (path === "/api/workflows/import") {
      return state.files[body.path] ? add(state.files[body.path]) : server.fail("not_found", 404);
    }
    if (path === "/api/workflows/snapshots") {
      const entry = server.project()?.manifest.snapshots.find((item) => item.id === body.snapshot);
      return entry ? server.json({ source: entry.name, snapshot: fakeSnapshot(++taken) }) : server.fail("snapshot_not_found", 404);
    }
    const frozen = path.match(/^\/api\/workflows\/([^/]+)\/(?:nodes\/([^/]+)\/snapshot|snapshots)$/);
    if (frozen && !frozen[2]) {
      return server.json(Object.fromEntries(state.documents[frozen[1]].definition.nodes.filter((node) => node.snapshot)
        .map((node) => [node.id, { outdated: false, missing: false, ...state.snapshots[node.id] }])));
    }
    if (frozen) {
      if (body.revision !== described(frozen[1]).revision) return server.fail("revision_conflict", 409);
      return state.refuseSnapshot
        ? server.json({ detail: state.refuseSnapshot }, 409) : server.json({ snapshot: fakeSnapshot(++taken) });
    }
    const asked = path.match(/^\/api\/workflows\/([^/]+)\/nodes\/([^/]+)\/inputs$/);
    if (asked) {
      const loop = new URLSearchParams(query).get("loop");
      const document = state.documents[asked[1]];
      return server.json(nodeInputs(loop ? insideOfLoop(document, loop)! : document, asked[2]));
    }
    const running = path.match(/^\/api\/workflows\/([^/]+)\/(runs?(?:\/.+)?|progress|history)$/);
    if (running) return results(running[1], method, running[2], body as RunRequest, new URLSearchParams(query));
    const route = path.match(/^\/api\/workflows\/([^/]+)(?:\/(export|undo|redo))?$/);
    if (!route) return null;
    const id = route[1];
    if (!state.documents[id]) return server.fail("workflow_not_found", 404);
    if (route[2] === "undo" || route[2] === "redo") {
      const way = route[2];
      if (state.refuse) return server.fail(state.refuse, 409);
      if (body.revision !== described(id).revision) return server.fail("revision_conflict", 409);
      const document = stacks[way][id]?.pop();
      if (!document) return server.fail(`nothing_to_${way}`, 409);
      (stacks[way === "undo" ? "redo" : "undo"][id] ??= []).push(state.documents[id]);
      return set(id, document);
    }
    if (route[2]) {
      const live = state.documents[id].definition.nodes.filter((node) => node.component?.mode === "live");
      const names = [...new Set(live.map((node) => String(node.component!.name)))];
      const outer = worthOf(state.documents[id], ...server.parameters())
        .filter((item) => item.level === "project" || item.level === "global");
      if (method === "GET") {
        return server.json({
          files: [], runs: state.history[id]?.length ?? 0, live: names,
          inherited: outer.map((item) => ({ id: item.id, type: item.type, value: item.value, level: item.level })), ...state.bundles.contents,
        });
      }
      const target = `${body.folder}\\${body.name}${body.format === "bundle" ? ".broomflow" : ".json"}`;
      if (state.exported.includes(target) && !body.overwrite) return server.fail("file_exists", 409);
      state.exported.push(target);
      return server.json({
        written: target, bytes: 2048, inherited: body.parameters, pinned: body.follow ? [] : names,
        requires: body.format === "bundle" ? state.bundles.requires : [],
      });
    }
    if (method === "DELETE") {
      delete state.documents[id];
      return server.json(server.list(listed().filter((item) => item.id !== id)));
    }
    if (method === "PUT") {
      if (state.refuse) return server.fail(state.refuse, 409);
      if (body.revision !== described(id).revision) return server.fail("revision_conflict", 409);
      if (drawn(body.document) !== drawn(state.documents[id])) {
        (stacks.undo[id] ??= []).push(state.documents[id]);
        stacks.redo[id] = [];
      }
      return set(id, body.document);
    }
    return server.json(described(id));
  };
}
