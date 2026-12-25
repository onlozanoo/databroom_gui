/** Parameters and values in the fake server: a small stand-in for what Core answers of them. */
import type { Parameter, ParameterLevel, ParameterValue, Scalar, UsedParameter } from "../api/parameters";
import type { GraphIssue, NodeBindings, WorkflowDocument, WorkflowNode } from "../api/workflows";
import { decisionIssues, takesOfDecision } from "./fakeDecisions";
import { loopIssues, namesShown } from "./fakeLoops";

/** What each operation can take from somewhere else, as Core says it. */
const TAKES: Record<string, NodeBindings["params"]> = {
  filter_rows: [{ name: "keep", types: ["bool"] }],
  handle_missing: [
    { name: "strategy", types: ["string"] }, { name: "value", types: ["float", "integer", "string", "bool"] },
    { name: "add_indicator", types: ["bool"] }, { name: "indicator_suffix", types: ["string"] },
  ],
  reconcile: [
    { name: "tolerance", types: ["float", "integer"] }, { name: "relative", types: ["bool"] }, { name: "mode", types: ["string"] },
  ],
};

export const MEASURES = [
  { name: "max", types: ["float", "integer", "string", "bool", "date"], column: true },
  { name: "mean", types: ["float"], column: true },
  { name: "size", types: ["integer"], column: false },
] as const;

const names = (text: string) => [...new Set(text.replace(/"[^"]*"|'[^']*'/g, "").match(/[A-Za-z_]\w*/g) ?? [])]
  .filter((name) => !["and", "or", "not"].includes(name)).sort();

export function takesOf(node: WorkflowNode): NodeBindings | null {
  const decides = takesOfDecision(node, names);
  if (decides) return decides;
  if (node.kind === "show") return { params: [], names: namesShown(node) };
  if (node.kind === "collection") return { params: [{ name: "value", types: ["float", "integer", "string", "bool", "date"] }], names: [] };
  if (!["operation", "combine", "validation", "custom"].includes(node.kind)) return null;
  const where = (node.config.kwargs as { where?: unknown } | undefined)?.where;
  const found = {
    params: TAKES[String(node.config.operation)] ?? [], names: typeof where === "string" ? names(where) : [],
  };
  return found.params.length || found.names.length ? found : null;
}

/** What each parameter is worth: the value of the first level that has one. */
export function worthOf(document: WorkflowDocument, project: Parameter[], computer: Parameter[], given: Record<string, Scalar> = {}) {
  return (document.definition.parameters ?? []).map((parameter): ParameterValue => {
    const { id, type } = parameter;
    const outside = (items: Parameter[]) => items.find((item) => item.id === id)?.default;
    const levels: [ParameterLevel, Scalar | undefined][] = [
      ["run", given[id]], ["workflow", parameter.default], ["project", outside(project)], ["global", outside(computer)],
    ];
    const [level, value] = levels.find(([, item]) => item !== undefined) ?? [null, null];
    const wrong = level && value !== null && value !== undefined && (typeof value === "string") !== ["string", "date"].includes(type);
    const code = !level ? "workflow_missing_parameter" : wrong ? "workflow_incompatible_type" : null;
    return { id, type, value: code ? null : value ?? null, level, code, message: code && `Parameter '${id}': ${code}` };
  });
}

const used = (node: WorkflowNode, worth: ParameterValue[]) => Object.values(node.bindings ?? {}).flatMap((source) =>
  ("parameter" in source ? [source.parameter] : "expression" in source ? names(source.expression) : [])
    .map((id) => ({ id, found: worth.find((item) => item.id === id) })));

/** What is wrong with the values of the nodes, apart from the parameters that have none. */
export function valueIssues(document: WorkflowDocument): GraphIssue[] {
  const declared = document.definition.parameters ?? [];
  return document.definition.nodes.flatMap((node) => [
    ...decisionIssues(node, names),
    ...loopIssues(node),
    ...used(node, declared.map((item) => ({ id: item.id }) as ParameterValue)).filter(({ found }) => !found).map(({ id }) => ({
      code: "workflow_unknown_parameter", message: `Node '${node.id}': there is no parameter '${id}'`, node_id: node.id, edge_id: null,
    })),
    ...Object.values(node.bindings ?? {}).filter((source) => "node" in source
      && !document.definition.nodes.some((other) => other.id === source.node)).map(() => ({
      code: "workflow_unknown_node", message: `Node '${node.id}': there is no such node`, node_id: node.id, edge_id: null,
    })),
  ]);
}

/** The first parameter that a node needs and has no value. */
export const lackingIn = (nodes: WorkflowNode[], worth: ParameterValue[]) =>
  nodes.flatMap((node) => used(node, worth)).find(({ found }) => found?.code)?.id ?? null;

/** What the values of a node are in a run. */
export const valuesIn = (node: WorkflowNode, worth: ParameterValue[]): Record<string, Scalar> => Object.fromEntries(
  Object.entries(node.bindings ?? {}).map(([target, source]) => [target,
    "parameter" in source ? worth.find((item) => item.id === source.parameter)!.value : "value" in source ? source.value : 42]));

export const usedIn = (worth: ParameterValue[]): UsedParameter[] =>
  worth.map(({ id, type, value, level }) => ({ id, type, value, level }));
