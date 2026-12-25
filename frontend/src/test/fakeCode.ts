/** A small stand-in for the code Core writes of a workflow, and for the order of its nodes. */
import type { CodePart, CodeSpan, ExportOrder, WorkflowCode } from "../api/workflowCode";
import { orderOf } from "../api/workflowCode";
import type { CodeLanguageId } from "../api/types";
import type { WorkflowDocument, WorkflowNode } from "../api/workflows";

export interface FakeCode {
  /** The nodes that no language can write but Databroom's, with why. */
  problems: Record<string, string>;
  /** The code of why, for those that have one. */
  reasons: Record<string, string>;
  notes: WorkflowCode["notes"];
  /** Answer what is asked with an error, or with the code (null). */
  refuse: ((body: CodeBody) => { code: string; status?: number; details?: unknown } | null) | null;
  /** What was asked. */
  asked: CodeBody[];
}

export const noCode = (): FakeCode => ({ problems: {}, reasons: {}, notes: [], refuse: null, asked: [] });

export interface CodeBody extends CodePart {
  revision: string;
  language: CodeLanguageId;
  engine: string;
  automatic?: boolean;
}

/** The nodes that ``part`` needs, in the order of the document. */
function planned(document: WorkflowDocument, { scope, targets }: CodePart): string[] {
  const { nodes, edges } = document.definition;
  const grow = (from: string[], next: (id: string) => string[]) => {
    const found = new Set(from);
    for (const id of found) next(id).forEach((other) => found.add(other));
    return [...found];
  };
  if (scope === "all") return nodes.map((node) => node.id);
  const after = scope === "branch" ? grow(targets, (id) => edges.filter((edge) => edge.from.node === id).map((edge) => edge.to.node)) : targets;
  const wanted = grow(after, (id) => edges.filter((edge) => edge.to.node === id).map((edge) => edge.from.node));
  return nodes.map((node) => node.id).filter((id) => wanted.includes(id));
}

export function orderIn(document: WorkflowDocument, part: CodePart): ExportOrder {
  const { order_mode: mode, preferred_order: preferred } = orderOf(document);
  const wanted = planned(document, part);
  const needs = Object.fromEntries(wanted.map((id) => [id, [...new Set(document.definition.edges
    .filter((edge) => edge.to.node === id && wanted.includes(edge.from.node)).map((edge) => edge.from.node))]]));
  const rank = (id: string) => {
    const at = mode === "automatic" ? -1 : preferred.indexOf(id);
    return at < 0 ? preferred.length + wanted.indexOf(id) : at;
  };
  const nodes: string[] = [];
  const choices: Record<string, string[]> = {};
  while (nodes.length < wanted.length) {
    const ready = wanted.filter((id) => !nodes.includes(id) && needs[id].every((other) => nodes.includes(other)));
    const [next, ...others] = ready.sort((a, b) => rank(a) - rank(b));
    if (others.length) choices[next] = others;
    nodes.push(next);
  }
  const kept = preferred.filter((id) => wanted.includes(id));
  const added = mode === "manual" ? wanted.filter((id) => !preferred.includes(id)) : [];
  const all = document.definition.nodes.map((node) => node.id);
  const removed = mode === "automatic" ? [] : preferred.filter((id) => !all.includes(id));
  const moved = mode === "manual" ? kept.filter((id, index) => needs[id].some((other) => kept.indexOf(other) > index)) : [];
  return { mode, nodes, choices, needs, added, removed, moved, changed: Boolean(added.length || removed.length || moved.length) };
}

const nameOf = (node: WorkflowNode) => String(node.label ?? node.config.name ?? node.config.source ?? node.config.operation ?? node.kind);

/** Three lines at the top, and for each node its name, what it does and an empty line. */
export function codeIn(document: WorkflowDocument, id: string, body: CodeBody, fake: FakeCode, calls: number,
                       language: { label: string; extension: string }): WorkflowCode {
  const order = orderIn(document, body);
  const lines = [`# Date: ${calls}`, `# ${language.label} · ${document.name} · ${body.scope}`, ""];
  const spans: CodeSpan[] = [];
  const write = (node: WorkflowNode, inside: string | null) => {
    const first = lines.length + 1;
    lines.push(`# ${nameOf(node)}`);
    if (fake.problems[node.id] && body.language !== "broom") lines.push("raise NotImplementedError");
    else lines.push(`${inside ? "    " : ""}${node.id} = ${node.kind}()`);
    const inner = (node.config.body as { nodes?: WorkflowNode[] } | undefined)?.nodes ?? [];
    inner.forEach((item) => write(item, node.id));
    spans.push({ node: node.id, inside, first, last: lines.length });
  };
  const find = (node: string) => document.definition.nodes.find((item) => item.id === node)!;
  order.nodes.forEach((node) => {
    write(find(node), null);
    lines.push("");
  });
  return {
    workflow: id, revision: body.revision, language: body.language, ...language, code: `${lines.join("\n")}\n`, spans,
    problems: body.language === "broom" ? [] : spans.filter((span) => fake.problems[span.node])
      .map(({ node, inside }) => ({ node, inside, reason: fake.problems[node], code: fake.reasons[node] ?? null })),
    notes: fake.notes, order, variables: {}, names: Object.fromEntries(order.nodes.map((node) => [node, nameOf(find(node))])),
  };
}
