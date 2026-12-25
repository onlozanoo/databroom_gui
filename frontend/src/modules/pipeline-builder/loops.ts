/**
 * A loop (``for_each``): a node with a graph of its own inside, which runs once for each round. That graph is seen and
 * edited as a workflow of its own (its *view*), and put back in the loop; the canvas, the settings and the results
 * work on a view as on any workflow. Pure functions; Core checks whatever is sent.
 */
import type { Binding, Parameter, ParameterType, ParameterValue, Scalar } from "../../api/parameters";
import type { WorkflowRun } from "../../api/workflowRuns";
import type { NodePorts, PortSpec, WorkflowDocument, WorkflowEdge, WorkflowGraph, WorkflowNode } from "../../api/workflows";

export const FOR_EACH = "for_each" as const;
/** They are only inside a loop: its data, and a value taken from every round. */
export const LOOP_INPUT = "loop_input" as const;
export const COLLECTION = "collection" as const;
/** What it says is seen in the results; it gives nothing to other nodes. */
export const SHOW = "show" as const;
/** Without one of them a loop gives nothing. */
export const GIVING: ReadonlySet<string> = new Set(["output", COLLECTION, SHOW]);

/** What has a name that nothing else has there. */
export const NAMED: ReadonlySet<string> = new Set(["output", COLLECTION]);
/** What the inside of a loop cannot have: another loop, and data of its own. */
export const isNotInside = (kind: string): boolean => kind === FOR_EACH || kind === "source" || kind === "snapshot";

/** The outputs of a loop: one for each output or collection inside, and the table that says how each round went. */
export const OUT = "out:";
export const SUMMARY = "summary";
/** What each round gets: its data, and the tables that are the same in all of them. */
export const ROUND = "round";
export const TABLE = "table:";
export const INPUT = "input";
export const INPUTS = "inputs";

export const LOOPS_OVER = ["groups", "values", "tables"] as const;
export type OverKind = (typeof LOOPS_OVER)[number];
export type Over =
  | { kind: "groups"; column: string; type: ParameterType }
  | { kind: "values"; type: ParameterType; values: Scalar[] }
  | { kind: "tables"; names?: Record<string, string> };

export const FORMS = ["list", "tuple", "set", "dict"] as const;
export type Form = (typeof FORMS)[number];

/** The name that the value of the round has until it is given another. */
export const FIRST_VARIABLE = "group";

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const isNamed = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);

export function overOf(node: WorkflowNode): Over {
  const over = (node.config.over ?? {}) as { kind?: unknown; column?: unknown; type?: unknown; values?: unknown; names?: unknown };
  if (over.kind === "tables") return { kind: "tables", names: (over.names ?? {}) as Record<string, string> };
  const type = (text(over.type) || "string") as ParameterType;
  if (over.kind === "values") return { kind: "values", type, values: Array.isArray(over.values) ? over.values as Scalar[] : [] };
  return { kind: "groups", column: text(over.column), type };
}

export interface Body {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

const NO_BODY: Body = { nodes: [], edges: [] };
export const bodyOf = (node: WorkflowNode): Body =>
  (node.kind === FOR_EACH ? { ...NO_BODY, ...(node.config.body as Partial<Body> | undefined) } : NO_BODY);

export const variableOf = (node: WorkflowNode): string => text(node.config.variable);
/** The type of the value of each round: of a table, its name. */
export function variableType(node: WorkflowNode): ParameterType {
  const over = overOf(node);
  return over.kind === "tables" ? "string" : over.type;
}

/** The names of the tables that are the same in every round. */
export const tablesOf = (node: WorkflowNode): string[] =>
  (Array.isArray(node.config.tables) ? [...new Set(node.config.tables.filter(isNamed))] : []);

/** The table that is the same in every round that an input inside gives; null: it gives the data of the round. */
export const tableOf = (node: WorkflowNode): string | null =>
  (text(node.config.input).startsWith(TABLE) ? text(node.config.input).slice(TABLE.length) : null);
/** What a collection gathers its values in. */
export const collectedAs = (node: WorkflowNode): Form => (FORMS.includes(node.config.as as Form) ? node.config.as as Form : "list");
/** How many rows of its table a ``show`` shows. */
export const shownRows = (node: WorkflowNode): number => (typeof node.config.rows === "number" ? node.config.rows : 0);

/** The nodes inside that give what the loop gives. */
export const givingOf = (node: WorkflowNode): WorkflowNode[] =>
  bodyOf(node).nodes.filter((inner) => inner.kind === "output" || inner.kind === COLLECTION);

/** The type of what a collection gathers, in a loop whose rounds have values of ``key``. */
export const collectionType = (config: Record<string, unknown>, key: ParameterType): string =>
  (config.as === "dict" ? `dict<${key},${text(config.type)}>` : `list<${text(config.type)}>`);
export const isCollectionType = (type: string): boolean => type.startsWith("list<") || type.startsWith("dict<");

const port = (name: string, type = "dataset", required = true): PortSpec => ({ name, type, required, variadic: false, min: 1 });

/** The ports of a loop, whatever else is wrong with it. */
export function loopPorts(node: WorkflowNode): NodePorts {
  const first = overOf(node).kind === "tables" ? { ...port(INPUTS), variadic: true } : port(INPUT);
  const key = variableType(node);
  return {
    inputs: [first, ...tablesOf(node).map((name) => port(TABLE + name))],
    outputs: [
      ...givingOf(node).map((inner) =>
        port(OUT + inner.id, inner.kind === COLLECTION ? collectionType(inner.config, key) : "dataset")),
      port(SUMMARY),
    ],
  };
}

/** The node inside a loop that an output of it is of. */
export const givenBy = (node: WorkflowNode, name: string): WorkflowNode | undefined =>
  (name.startsWith(OUT) ? givingOf(node).find((inner) => OUT + inner.id === name) : undefined);

/** The output that is seen when none is asked for: its first table, or its summary. */
export const mainOutput = (node: WorkflowNode): string => {
  const first = givingOf(node).find((inner) => inner.kind === "output");
  return first ? OUT + first.id : SUMMARY;
};

/** Whether a loop gives a single table, which is what a snapshot holds: no other output, and nothing uses its summary. */
export const givesOneTable = (document: WorkflowDocument, node: WorkflowNode): boolean => {
  const given = givingOf(node);
  return given.length === 1 && given[0].kind === "output"
    && !document.definition.edges.some((edge) => edge.from.node === node.id && edge.from.port === SUMMARY);
};

// -- its inside, as a workflow ----------------------------------------------------------------------------------------

export const loopIn = (document: WorkflowDocument | null | undefined, id: string | null | undefined): WorkflowNode | undefined =>
  (id ? document?.definition.nodes.find((node) => node.id === id && node.kind === FOR_EACH) : undefined);

const views = new WeakMap<WorkflowDocument, Map<string, WorkflowDocument>>();

/** The inside of a loop as a workflow: its nodes, how it is drawn, and the parameters that can be used in it, with the
 *  value of the round as one more. The same object for the same document; null when there is no such loop. */
export function viewOf(document: WorkflowDocument, loop: string): WorkflowDocument | null {
  const known = views.get(document)?.get(loop);
  if (known) return known;
  const node = loopIn(document, loop);
  if (!node) return null;
  const { nodes, edges } = bodyOf(node);
  const variable = variableOf(node);
  const parameters: Parameter[] = (document.definition.parameters ?? []).filter((item) => item.id !== variable);
  if (variable) parameters.push({ id: variable, type: variableType(node), round: true });
  const view: WorkflowDocument = {
    ...document,
    definition: { ...document.definition, parameters, nodes, edges },
    presentation: document.presentation?.inside?.[loop] ?? {},
  };
  if (!views.has(document)) views.set(document, new Map());
  views.get(document)!.set(loop, view);
  return view;
}

/** The name of the value of the round, in a view. */
export const roundOf = (view: WorkflowDocument): string | undefined => view.definition.parameters?.find((item) => item.round)?.id;

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** ``document`` with what ``view`` has inside the loop. What used an output that is no longer there loses the
 *  connection; the same document when the view is as it was. */
export function putInside(document: WorkflowDocument, loop: string, view: WorkflowDocument): WorkflowDocument {
  const node = loopIn(document, loop);
  const before = viewOf(document, loop);
  if (!node || !before || view === before) return document;
  const { nodes, edges } = view.definition;
  let next = document;
  if (nodes !== before.definition.nodes || edges !== before.definition.edges) {
    const changed = { ...node, config: { ...node.config, body: { ...bodyOf(node), nodes, edges } } };
    const gives = new Set(givingOf(changed).map((inner) => OUT + inner.id));
    next = {
      ...next,
      definition: {
        ...next.definition,
        nodes: next.definition.nodes.map((item) => (item === node ? changed : item)),
        edges: next.definition.edges.filter((edge) =>
          edge.from.node !== loop || !edge.from.port.startsWith(OUT) || gives.has(edge.from.port)),
      },
    };
  }
  // the parameters of the workflow can be made from inside too
  const variable = variableOf(node);
  const own = (parameters: Parameter[] | undefined) => (parameters ?? []).filter((item) => item.id !== variable);
  const parameters = own(view.definition.parameters);
  const had = document.definition.parameters ?? [];
  if (!same(parameters, own(had))) {
    next = {
      ...next, definition: { ...next.definition, parameters: [...had.filter((item) => item.id === variable), ...parameters] },
    };
  }
  if (view.presentation !== before.presentation) {
    next = {
      ...next,
      presentation: { ...next.presentation, inside: { ...next.presentation?.inside, [loop]: view.presentation } },
    };
  }
  return next;
}

/** What is known of the inside of a loop, as the graph of its view. ``value``: of the round, when it is known. */
export function graphInside(graph: WorkflowGraph, document: WorkflowDocument, loop: string, value?: Scalar): WorkflowGraph {
  const node = loopIn(document, loop);
  const known = graph.inside?.[loop];
  const variable = node ? variableOf(node) : "";
  const round: ParameterValue[] = node && variable
    ? [{ id: variable, type: variableType(node), value: value ?? null, level: null, code: null, message: null }] : [];
  return {
    issues: known?.issues ?? [], ports: known?.ports ?? {}, untrusted: known?.untrusted ?? [], components: known?.components,
    bindings: known?.bindings, notices: known?.notices,
    parameters: [...(graph.parameters ?? []).filter((item) => item.id !== variable), ...round],
  };
}

/** Whether what is wrong with a loop is outside its inside: then none of its rounds can run. */
export const isInner = (issue: { inside?: string | null; inside_edge?: string | null }): boolean =>
  Boolean(issue.inside || issue.inside_edge);

// -- changes of its settings ------------------------------------------------------------------------------------------

/** What a new loop has: over the groups of a column still to be chosen, and inside what each round gets, as it came. */
export function firstLoop(name: string, [input, output, link]: [string, string, string], variable: string): Record<string, unknown> {
  return {
    over: { kind: "groups", column: "", type: "string" },
    variable,
    body: {
      nodes: [{ id: input, kind: LOOP_INPUT, config: {} }, { id: output, kind: "output", config: { name } }],
      edges: [{ id: link, from: { node: input, port: "dataset" }, to: { node: output, port: INPUT } }],
    },
  };
}

/** A name for the value of the round, from that of its column and different from the parameters. */
export function variableFrom(column: string, taken: Iterable<string>): string {
  const plain = column.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  const stem = !plain ? FIRST_VARIABLE : /^[0-9]/.test(plain) ? `${FIRST_VARIABLE}_${plain}` : plain;
  // the words that mean something else in an expression
  const base = /^(True|False|None|and|or|not|in|is|if|else|for|lambda)$/.test(stem) ? `${stem}_` : stem;
  const used = new Set(taken);
  let found = base;
  for (let number = 2; used.has(found); number++) found = `${base}_${number}`;
  return found;
}

export const isVariable = isNamed;

/** ``text`` with the name ``from`` as ``to`` wherever it is a name, and not part of a text or of another one. */
export const withName = (expression: string, from: string, to: string): string =>
  expression.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|[\p{L}_][\p{L}\p{N}_]*/gu, (found) => (found === from ? to : found));

const withInner = (node: WorkflowNode, change: (inner: WorkflowNode) => WorkflowNode): Body => {
  const body = bodyOf(node);
  return { ...body, nodes: body.nodes.map(change) };
};

/** A node that takes its values from the parameter ``to`` wherever it took them from ``from``. */
export function withParameterNamed(node: WorkflowNode, from: string, to: string): WorkflowNode {
  if (!node.bindings) return node;
  const renamed = (source: Binding): Binding => {
    if ("parameter" in source) return source.parameter === from ? { ...source, parameter: to } : source;
    if ("expression" in source) return { ...source, expression: withName(source.expression, from, to) };
    return source;
  };
  return {
    ...node, bindings: Object.fromEntries(Object.entries(node.bindings).map(([target, source]) => [target, renamed(source)])),
  };
}

/** The configuration of a loop with another name for the value of its rounds, also where it is used inside. */
export function withVariable(node: WorkflowNode, name: string): Record<string, unknown> {
  const before = variableOf(node);
  return {
    ...node.config, variable: name,
    ...(before && before !== name ? { body: withInner(node, (inner) => withParameterNamed(inner, before, name)) } : {}),
  };
}

/** The configuration of a loop with another name for one of the tables that are the same in every round. */
export const withTableName = (node: WorkflowNode, from: string, to: string): Record<string, unknown> => ({
  ...node.config,
  tables: tablesOf(node).map((name) => (name === from ? to : name)),
  body: withInner(node, (inner) => (inner.kind === LOOP_INPUT && inner.config.input === TABLE + from
    ? { ...inner, config: { ...inner.config, input: TABLE + to } } : inner)),
});

export const withTables = (node: WorkflowNode, names: string[]): Record<string, unknown> => {
  const { tables: _, ...rest } = node.config;
  return names.length ? { ...rest, tables: names } : rest;
};

/** The connections into a loop as another configuration leaves them: those of a table that has another name go with it,
 *  those of one that is no longer there are lost, and what it goes over takes several or only the first. */
export function intoLoop(before: WorkflowNode, after: WorkflowNode, edges: WorkflowEdge[]): WorkflowEdge[] {
  const lost = tablesOf(before).filter((name) => !tablesOf(after).includes(name));
  const fresh = tablesOf(after).filter((name) => !tablesOf(before).includes(name));
  const renamed = lost.length === 1 && fresh.length === 1;
  const [was, is] = [before, after].map((node) => (overOf(node).kind === "tables" ? INPUTS : INPUT));
  const mine = edges.filter((edge) => edge.to.node === before.id && edge.to.port === was)
    .sort((one, other) => (one.order ?? 0) - (other.order ?? 0) || one.id.localeCompare(other.id));
  if (!lost.length && was === is) return edges;
  return edges.flatMap((edge) => {
    if (edge.to.node !== before.id) return [edge];
    if (edge.to.port === was && was !== is) {
      const { order: _, ...plain } = edge;
      if (is === INPUTS) return [{ ...plain, to: { ...edge.to, port: is }, order: 0 }];
      return edge === mine[0] ? [{ ...plain, to: { ...edge.to, port: is } } as WorkflowEdge] : [];
    }
    if (!lost.some((name) => TABLE + name === edge.to.port)) return [edge];
    return renamed ? [{ ...edge, to: { ...edge.to, port: TABLE + fresh[0] } }] : [];
  });
}

/** What says which of its tables a connection into a loop brings. */
const tableKey = (from: { node: string; port: string }) => `${from.node}:${from.port}`;

export interface LoopTable {
  /** Of the connection that brings it. */
  edge: string;
  key: string;
  from: { node: string; port: string };
  /** The value of its round: the name it was given, or that of its source. */
  name: string;
}

/** The tables that a loop goes over, in the order of its rounds. */
export function loopTables(document: WorkflowDocument, node: WorkflowNode): LoopTable[] {
  const over = overOf(node);
  if (over.kind !== "tables") return [];
  return document.definition.edges.filter((edge) => edge.to.node === node.id && edge.to.port === INPUTS)
    .sort((one, other) => (one.order ?? 0) - (other.order ?? 0) || one.id.localeCompare(other.id))
    .map(({ id, from }) => {
      const source = document.definition.nodes.find((item) => item.id === from.node && item.kind === "source")?.config.source;
      return { edge: id, key: tableKey(from), from, name: over.names?.[tableKey(from)] || text(source) || from.node };
    });
}

/** A loop that goes over tables, with the one that already reached it: from a step, its round is called ``title``. */
export function overTables(document: WorkflowDocument, node: WorkflowNode, title: (giver: WorkflowNode) => string): Over {
  const from = document.definition.edges.find((edge) => edge.to.node === node.id && edge.to.port === INPUT)?.from;
  const giver = document.definition.nodes.find((item) => item.id === from?.node);
  return { kind: "tables", ...(from && giver && giver.kind !== "source" ? { names: { [tableKey(from)]: title(giver) } } : {}) };
}

/** The configuration of a loop with a name for one of the tables it goes over; an empty one gives it back its own. */
export function withRoundNamed(node: WorkflowNode, key: string, name: string): Record<string, unknown> {
  const over = overOf(node);
  if (over.kind !== "tables") return node.config;
  const { [key]: _, ...names } = over.names ?? {};
  if (name.trim()) names[key] = name.trim();
  return { ...node.config, over: { kind: over.kind, ...(Object.keys(names).length ? { names } : {}) } };
}

/** The configuration of the loop ``id`` once a table reaches it from a step, which is called ``title``: its round has that
 *  name, and not the id of the step. Null: there is nothing to say. */
export function withTableFrom(document: WorkflowDocument, id: string, from: { node: string; port: string }, title: string) {
  const node = loopIn(document, id);
  const tables = node ? loopTables(document, node) : [];
  const mine = tables.find((item) => item.key === tableKey(from));
  if (!node || !mine || mine.name !== from.node) return null;
  let name = title;
  for (let number = 2; tables.some((item) => item !== mine && item.name === name); number++) name = `${title} ${number}`;
  return withRoundNamed(node, mine.key, name);
}

// -- values and rounds ------------------------------------------------------------------------------------------------

/** Where a value can be taken from: a node that takes one out of a table, or what a loop gathers. */
export interface Giver {
  node: WorkflowNode;
  /** Of a loop: which of its collections. */
  port?: string;
  type: string;
}

export const giversOf = (document: WorkflowDocument): Giver[] => document.definition.nodes.flatMap((node): Giver[] => {
  if (node.kind === "value") return [{ node, type: text(node.config.type) }];
  if (node.kind !== FOR_EACH || node.snapshot) return [];
  return loopPorts(node).outputs.filter((item) => isCollectionType(item.type))
    .map((item) => ({ node, port: item.name, type: item.type }));
});

/** The values of the rounds of a loop: the first thousand, and how many there are. */
export interface KnownRounds {
  values: Scalar[];
  total: number;
}

/** The rounds of a loop that can be told: those that are written in it, or the ones its last run had. */
export function knownRounds(node: WorkflowNode, runs: (WorkflowRun | undefined)[]): KnownRounds | null {
  const over = overOf(node);
  if (over.kind === "values") return over.values.length ? { values: over.values, total: over.values.length } : null;
  return roundValues(runs, node.id);
}

/** The values of the rounds of a loop, as its last run says them. */
export function roundValues(runs: (WorkflowRun | undefined)[], loop: string): KnownRounds | null {
  const found = runs.flatMap((run) => {
    if (!run) return [];
    if (run.loop) return run.loop.node === loop ? [{ at: run.started_at, values: run.loop.values, total: run.loop.total }] : [];
    const rounds = run.nodes.find((node) => node.node_id === loop)?.rounds;
    return rounds ? [{ at: run.started_at, values: rounds.values, total: rounds.total }] : [];
  });
  const [last] = found.sort((one, other) => other.at.localeCompare(one.at));
  return last ?? null;
}

/** The round of each loop that is run when it is only one; a loop that is not there runs its first one. */
export type Rounds = Record<string, Scalar>;
export const NO_ROUNDS: Rounds = {};
