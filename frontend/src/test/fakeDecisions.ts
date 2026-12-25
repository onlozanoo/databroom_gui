/** The nodes that choose a branch, bring branches together or check a table, in the fake server. */
import type { CheckResult, NodeRun } from "../api/workflowRuns";
import type { GraphIssue, NodeBindings, PortSpec, WorkflowCatalog, WorkflowDocument, WorkflowNode } from "../api/workflows";

const port = (name: string, extra: Partial<PortSpec> = {}): PortSpec =>
  ({ name, type: "dataset", required: true, variadic: false, min: 1, ...extra });
const measures = () => [
  { name: "max", types: ["float", "integer", "string", "bool", "date"], column: true },
  { name: "size", types: ["integer"], column: false },
] as NonNullable<WorkflowCatalog["nodes"][0]["measures"]>;

export const DECISION_NODES: WorkflowCatalog["nodes"] = [
  { kind: "if", inputs: [port("input")], outputs: [port("true"), port("false")], measures: measures() },
  { kind: "switch", inputs: [port("input")], outputs: [port("other")], measures: measures(), modes: ["value", "conditions"] },
  { kind: "select", inputs: [port("inputs", { variadic: true, min: 2 })], outputs: [port("result")] },
  {
    kind: "assert", inputs: [port("input")], outputs: [port("data"), port("report")], measures: measures(),
    checks: ["not_null", "completeness", "unique", "in_set", "range", "regex", "dtype", "rule", "temporal_order", "monotonic",
      "compare", "referential", "table"].map((type) => ({ type, keys: [] })),
  },
];

interface Rule {
  type: string;
  expr?: string;
  other?: string;
  column?: string;
}
type Case = { id: string; values?: unknown[]; condition?: string };
const casesOf = (node: WorkflowNode) => (node.config.cases ?? []) as Case[];
const rulesOf = (node: WorkflowNode) => (node.config.checks ?? []) as Rule[];

export const portsIn = (node: WorkflowNode): PortSpec[] => (node.kind === "assert"
  ? rulesOf(node).flatMap((rule) => (rule.type === "referential" ? [port(`ref:${rule.other}`)] : [])) : []);
const outputsOf = (node: WorkflowNode): string[] => (node.kind === "if" ? ["true", "false"]
  : node.kind === "switch" ? [...casesOf(node).map((item) => `case:${item.id}`), "other"] : []);

const conditionsOf = (node: WorkflowNode): string[] => (node.kind === "if" ? [String(node.config.condition ?? "")]
  : node.kind === "switch" && node.config.mode === "conditions" ? casesOf(node).map((item) => item.condition ?? "")
  : node.kind === "assert" ? rulesOf(node).flatMap((rule) => (rule.type === "table" ? [rule.expr ?? ""] : [])) : []);

export function takesOfDecision(node: WorkflowNode, names: (text: string) => string[]): NodeBindings | null {
  if (!["if", "switch", "assert"].includes(node.kind)) return null;
  const byValue = node.kind === "switch" && node.config.mode !== "conditions";
  const rows = node.kind === "assert" ? rulesOf(node).flatMap((rule) => (rule.type === "rule" ? names(rule.expr ?? "") : [])) : [];
  return {
    params: byValue ? [{ name: "value", types: ["integer", "string", "bool", "date"] }] : [],
    names: [...new Set([...conditionsOf(node).flatMap(names), ...rows])].sort(),
  };
}

/** What is wrong with one of them, as Core would find it first. */
export function decisionIssues(node: WorkflowNode, names: (text: string) => string[]): GraphIssue[] {
  const conditions = conditionsOf(node);
  const wrong = (message: string): GraphIssue[] =>
    [{ code: "workflow_invalid_config", message: `Node '${node.id}': ${message}`, node_id: node.id, edge_id: null }];
  const broken = conditions.find((text) => text.trim().endsWith(">"));
  if (broken) return wrong(`Syntax error in expression '${broken}'`);
  if (conditions.some((text) => !text.trim())) return wrong("a condition is empty");
  if (node.kind === "switch" && node.config.mode !== "conditions") {
    const values = casesOf(node).flatMap((item) => item.values ?? []);
    const twice = values.find((value, index) => values.indexOf(value) !== index);
    if (twice !== undefined) return wrong(`the value '${String(twice)}' is in two cases`);
    if (casesOf(node).some((item) => !item.values?.length)) return wrong("a case has no values");
    if (!node.bindings?.value) return wrong("'value' has no value");
  }
  if (node.kind === "assert" && !rulesOf(node).length) return wrong("at least one rule is needed");
  const lacking = conditions.flatMap(names).find((name) => !node.bindings?.[name]);
  return lacking ? wrong(`'${lacking}' has no value`) : [];
}

/** What the decisions of a run leave out. ``chosen``: the output of each one, over the first. */
export function omissions(document: WorkflowDocument, chosen: Record<string, string>) {
  const { nodes, edges } = document.definition;
  const omitted: Record<string, NonNullable<NodeRun["omitted_by"]>> = {};
  const portOf = (node: WorkflowNode) => chosen[node.id] ?? outputsOf(node)[0];
  const lost = (edge: (typeof edges)[0]) => {
    const giver = nodes.find((node) => node.id === edge.from.node)!;
    if (omitted[giver.id]) return omitted[giver.id];
    return outputsOf(giver).length && portOf(giver) !== edge.from.port ? { node: giver.id, port: portOf(giver) } : null;
  };
  for (let grown = true; grown;) {
    grown = false;
    for (const node of nodes) {
      if (omitted[node.id]) continue;
      const into = edges.filter((edge) => edge.to.node === node.id);
      const gone = into.map(lost);
      const joins = node.kind === "select" || node.config.allow_skipped === true;
      const cause = joins ? gone.every(Boolean) && gone[0] : gone.find(Boolean);
      if (cause) {
        omitted[node.id] = cause;
        grown = true;
      }
    }
  }
  const told = (node: WorkflowNode): Partial<NodeRun> => {
    if (outputsOf(node).length) return { decision: { port: portOf(node), also: [] } };
    if (node.kind !== "select" && node.config.allow_skipped !== true) return {};
    const into = edges.filter((edge) => edge.to.node === node.id);
    const names = (missing: boolean) => into.filter((edge) => Boolean(lost(edge)) === missing).map((edge) => edge.from.node);
    return { branches: { used: names(false), missing: names(true) } };
  };
  return { omitted, told };
}

export const fakeCheck = (change: Partial<CheckResult>): CheckResult => ({
  check: 0, name: "rule", type: "not_null", columns: "amount", limits: { critical: 0 }, passed: true, severity: null, n_rows: 250,
  n_failed: 0, pct_failed: 0, reason: null, values: {}, ...change,
});

/** What the rules of a node do to its run. */
export function checkedRun(checks: CheckResult[] | undefined, preview: boolean): Partial<NodeRun> {
  if (!checks) return {};
  const stops = checks.some((check) => check.severity === "critical");
  const warns = checks.some((check) => check.severity === "warning");
  return {
    checks,
    warnings: [
      ...(warns ? [{ code: "check_warning", message: "It does not meet a rule" }] : []),
      ...(stops && preview ? [{ code: "checks_failed", message: "It would stop" }] : []),
    ],
    ...(stops && !preview ? {
      status: "failed" as const, code: "workflow_checks_failed", message: "It does not meet a rule", rows: null, kept: null,
    } : {}),
  };
}
