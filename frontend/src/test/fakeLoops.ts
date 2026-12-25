/** Loops, collections and what shows something, in the fake server: a small stand-in for Core's. */
import type { ParameterType, Scalar } from "../api/parameters";
import type { LoopOutput, NodeRun, RoundRun } from "../api/workflowRuns";
import type {
  GraphIssue, NodePorts, PortSpec, WorkflowCatalog, WorkflowDocument, WorkflowEdge, WorkflowGraph, WorkflowNode,
} from "../api/workflows";

const OUT = "out:";
const SUMMARY = "summary";

const port = (name: string, extra: Partial<PortSpec> = {}): PortSpec =>
  ({ name, type: "dataset", required: true, variadic: false, min: 1, ...extra });

export const LOOP_NODES: WorkflowCatalog["nodes"] = [
  { kind: "for_each", inputs: [port("input")], outputs: [port("summary")], places: ["workflow"], default_rounds: 100, max_rounds: 10_000 },
  { kind: "loop_input", inputs: [], outputs: [port("dataset")], places: ["loop"] },
  { kind: "collection", inputs: [], outputs: [], places: ["loop"] },
  {
    kind: "show", inputs: [port("input", { required: false, min: 0 })], outputs: [], places: ["workflow", "loop"], max_rows: 50,
    measures: [{ name: "size", types: ["integer"], column: false }],
  },
];

/** What a run of a loop says, over all its rounds going well. */
export interface FakeRounds {
  /** The values of its rounds, over two groups. */
  values?: Scalar[];
  /** The rounds that fail (from 1), with the node inside and what it says. */
  failing?: Record<number, Pick<RoundRun, "checks"> & { node: string; message: string }>;
  /** What each step that shows something shows, by its id. */
  shown?: Record<string, (value: Scalar) => string>;
  /** What each collection takes in each round, by its id. */
  taken?: Record<string, (value: Scalar) => Scalar>;
  /** The outputs that no round gives. */
  leftOut?: string[];
}

export const loopsIn = (document: WorkflowDocument): WorkflowNode[] => document.definition.nodes.filter((node) => node.kind === "for_each");

// how a document has a loop, read here on its own: what the module reads is what is tested
interface LoopConfig {
  over?: { kind?: string; column?: string; type?: ParameterType; values?: Scalar[] };
  variable?: string;
  tables?: string[];
  body?: { nodes: WorkflowNode[]; edges: WorkflowEdge[] };
}
const configOf = (node: WorkflowNode) => node.config as LoopConfig;
const bodyOf = (node: WorkflowNode) => configOf(node).body ?? { nodes: [], edges: [] };
const givingOf = (node: WorkflowNode) => bodyOf(node).nodes.filter((inner) => ["output", "collection"].includes(inner.kind));
const typeOfValue = (node: WorkflowNode): ParameterType => {
  const { over } = configOf(node);
  return over?.kind === "tables" ? "string" : over?.type ?? "string";
};

export function portsOfLoop(node: WorkflowNode): NodePorts | null {
  if (node.kind !== "for_each") return null;
  const gathered = ({ as, type }: WorkflowNode["config"]) => (as === "dict" ? `dict<${typeOfValue(node)},${type}>` : `list<${type}>`);
  return {
    inputs: [
      configOf(node).over?.kind === "tables" ? port("inputs", { variadic: true }) : port("input"),
      ...(configOf(node).tables ?? []).map((name) => port(`table:${name}`)),
    ],
    outputs: [
      ...givingOf(node).map((inner) => port(OUT + inner.id, inner.kind === "output" ? {} : { type: gathered(inner.config) })), port(SUMMARY),
    ],
  };
}

/** The inside of a loop, as a workflow. */
export function insideOfLoop(document: WorkflowDocument, loop: string): WorkflowDocument | null {
  const node = loopsIn(document).find((item) => item.id === loop);
  if (!node) return null;
  const { variable } = configOf(node);
  const others = (document.definition.parameters ?? []).filter((item) => item.id !== variable);
  return {
    ...document,
    definition: {
      ...document.definition, ...bodyOf(node), parameters: variable ? [...others, { id: variable, type: typeOfValue(node), round: true }] : others,
    },
  };
}

/** The port of its loop that brings what an input inside gives. */
export const portOfInput = (node: WorkflowNode, loop: WorkflowNode): string => {
  const given = String(node.config.input ?? "round");
  return given !== "round" ? given : configOf(loop).over?.kind === "tables" ? "inputs" : "input";
};

/** What is wrong with the node itself, as Core would find it first. */
export function loopIssues(node: WorkflowNode): GraphIssue[] {
  const wrong = (message: string, code = "invalid_config"): GraphIssue[] =>
    [{ code: `workflow_${code}`, message: `Node '${node.id}': ${message}`, node_id: node.id, edge_id: null }];
  if (node.kind === "collection" && !node.bindings?.value) return wrong("'value' has no value");
  if (node.kind === "show" && !String(node.config.text ?? "").trim() && !node.config.rows) return wrong("it has nothing to show");
  if (node.kind === "output" && node.config.shape === "columns" && !node.config.value) return wrong("'value' is the column");
  if (node.kind !== "for_each") return [];
  const { over = {} } = configOf(node);
  if (over.kind === "groups" && !over.column) return wrong("'over.column' is the column whose values make the groups");
  if (over.kind === "values" && !over.values?.length) return wrong("'over.values' is the list of the values, at least one");
  const gives = bodyOf(node).nodes.some((inner) => ["output", "collection", "show"].includes(inner.kind));
  return gives ? [] : wrong("it gives nothing", "nothing_given");
}

const NAMES = /\{([A-Za-z_]\w*)(?::[^}]*)?\}/g;
export const namesShown = (node: WorkflowNode): string[] =>
  [...new Set([...String(node.config.text ?? "").matchAll(NAMES)].map((found) => found[1]))].sort();

/** What is known of the inside of each loop, and the same problems as those of the loop they are in. */
export function insides(document: WorkflowDocument, check: (view: WorkflowDocument) => WorkflowGraph) {
  const inside: NonNullable<WorkflowGraph["inside"]> = {};
  const issues: GraphIssue[] = [];
  for (const { id } of loopsIn(document)) {
    const graph = check(insideOfLoop(document, id)!);
    inside[id] = { ...graph, notices: [], components: {}, engines: {} };
    issues.push(...graph.issues.map(({ node_id, edge_id, ...issue }) => ({
      ...issue, node_id: id, edge_id: null, ...(node_id ? { inside: node_id } : { inside_edge: edge_id }),
    })));
  }
  return { inside, issues };
}

export function roundValues(node: WorkflowNode, given: FakeRounds | undefined): Scalar[] {
  const { over } = configOf(node);
  return given?.values ?? (over?.kind === "values" ? over.values! : ["North", "South"]);
}

const FIRST = 100;

/** How a loop went. */
export function ranLoop(node: WorkflowNode, given: FakeRounds | undefined, preview: boolean, chosen: Scalar | undefined): Partial<NodeRun> {
  const values = roundValues(node, given);
  const found = chosen === undefined ? 0 : values.indexOf(chosen);
  const rounds = preview ? [Math.max(found, 0)] : values.map((_, index) => index);
  const giving = givingOf(node);
  const tables = giving.filter((inner) => inner.kind === "output");
  const left = given?.leftOut ?? [];
  const ran = rounds.map((index): RoundRun => {
    const failed = given?.failing?.[index + 1];
    const value = values[index];
    return {
      number: index + 1, value, status: failed ? "failed" : "success", message: failed?.message ?? null, node: failed?.node ?? null,
      checks: failed?.checks ?? null,
      rows: failed ? {} : Object.fromEntries(tables.filter((inner) => !left.includes(OUT + inner.id)).map((inner) => [OUT + inner.id, FIRST + index])),
      shown: failed ? [] : bodyOf(node).nodes.filter((inner) => inner.kind === "show").map((inner) => ({
        node: inner.id, text: given?.shown?.[inner.id]?.(value) ?? null, table: null,
      })),
      left_out: left,
    };
  });
  const well = ran.filter((round) => round.status === "success");
  const stops = well.length < ran.length && (node.config.on_round_error !== "continue" || !well.length);
  const outputs: Record<string, LoopOutput> = Object.fromEntries(giving.map((inner): [string, LoopOutput] => {
    const base = { name: String(inner.config.name), type: "dataset", rows: null, columns: null, value: null };
    if (inner.kind === "output") {
      const at = OUT + inner.id;
      return [at, left.includes(at) ? base : { ...base, rows: well.reduce((sum, round) => sum + round.rows[at], 0) }];
    }
    const as = inner.config.as as "list" | "dict";
    const items = well.map((round) => given?.taken?.[inner.id]?.(round.value) ?? null);
    return [OUT + inner.id, {
      ...base, type: as === "dict" ? "dict<string,string>" : "list<string>",
      value: { as, type: String(inner.config.type), items: as === "dict" ? well.map((round, index) => [round.value, items[index]]) : items },
    }];
  }));
  outputs[SUMMARY] = { name: "summary", type: "dataset", rows: ran.length, columns: null, value: null };
  const failed = ran.find((round) => round.status === "failed");
  return {
    rounds: { total: values.length, values, ran: stops ? ran.slice(0, ran.indexOf(failed!) + 1) : ran, left_out: left },
    warnings: preview && found < 0 ? [{ code: "round_not_found", message: "It has no such round" }] : [],
    ...(stops ? { status: "failed", code: "workflow_execution_failed", message: "a round failed", rows: null, kept: null, outputs: null }
      : { outputs, rows: Object.values(outputs)[0].rows }),
  };
}

/** The parameters of the inside with the value of its round. */
export const withRound = (view: WorkflowDocument, node: WorkflowNode, value: Scalar): WorkflowDocument => ({
  ...view, definition: {
    ...view.definition,
    parameters: view.definition.parameters!.map((item) => (item.id === configOf(node).variable ? { ...item, default: value } : item)),
  },
});
