/**
 * Between a Core workflow document, the only truth of what runs, and what the canvas draws. The changes made on the
 * canvas are edits of the document: nothing of the canvas library is kept in it.
 */
import type { Edge, Node } from "@xyflow/react";

import type { Binding, Parameter } from "../../api/parameters";
import type {
  CanvasAnnotation, CanvasGroup, ErrorRule, GraphIssue, NodeComponent, NodePorts, NodeSnapshot, PortSpec, WorkflowCatalog,
  WorkflowDocument, WorkflowEdge, WorkflowGraph, WorkflowNode,
} from "../../api/workflows";
import { ASSERT, casePort, casesOf, referenceInputs, SWITCH, switchOutputs, type Bindings } from "./decisions";
import { bodyOf, FOR_EACH, givingOf, intoLoop, loopPorts, variableOf } from "./loops";
import { parametersOf, withParameters } from "./nodeForm";

export interface Point {
  x: number;
  y: number;
}

export interface Box extends Point {
  width: number;
  height: number;
}

export interface Viewport extends Point {
  zoom: number;
}

export type FlowNodeData = { node: WorkflowNode; ports: NodePorts; issues: GraphIssue[]; comment: string };
export type StepFlowNode = Node<FlowNodeData, "step">;
export type GroupFlowNode = Node<{ group: CanvasGroup; members: number }, "group">;
export type NoteFlowNode = Node<{ annotation: CanvasAnnotation }, "note">;
export type FlowItem = StepFlowNode | GroupFlowNode | NoteFlowNode;

/** The handles of a collapsed group, where the connections of its members are drawn. */
export const GROUP_IN = "group-in";
export const GROUP_OUT = "group-out";

/** The sizes of what is drawn without one of its own, and the smallest a group and a note can be made. */
export const SIZE = {
  step: { width: 200, height: 56 },
  note: { width: 220, height: 120 },
  markdown: { width: 280, height: 180 },
  group: { width: 360, height: 240 },
  groupMin: { width: 160, height: 100 },
  noteMin: { width: 120, height: 60 },
};
/** The room each output of a node with several takes, for its name. */
const OUTPUT_WIDTH = 84;

/** How wide a node is drawn: one with many outputs has room for the name of each. */
export function stepWidth(node: WorkflowNode): number {
  const outputs = node.kind === SWITCH ? switchOutputs(node).length : node.kind === FOR_EACH ? givingOf(node).length + 1 : 1;
  return Math.max(SIZE.step.width, outputs * OUTPUT_WIDTH);
}

/** The room a group leaves around its members: at the sides, and above them for its label. */
const PADDING = 24;
const HEADER = 40;

export type GraphEdit =
  | {
      type: "addNode"; id: string; kind: string; config: Record<string, unknown>; label?: string; snapshot?: NodeSnapshot;
      component?: NodeComponent; bindings?: Bindings; position: Point;
    }
  | { type: "addAnnotation"; id: string; annotationType: "note" | "markdown"; position: Point }
  /** Around its members when it has any, else at ``position``. */
  /** ``heights``: of the nodes as they are drawn, taller than usual when a name takes several lines. */
  | { type: "addGroup"; id: string; label: string; members: string[]; position?: Point; heights?: Record<string, number> }
  | {
      type: "connect"; id: string; source: string; sourcePort: string; target: string; targetPort: string;
      /** The input is variadic: the connection takes the next order. */
      ordered: boolean;
    }
  /** ``nodes``: any of what is drawn (nodes, notes, groups). A group goes without its members. */
  | { type: "remove"; nodes: string[]; edges: string[] }
  /** Where things were dragged: a group takes its members, and the rest join or leave the groups they are over. */
  | { type: "move"; positions: Record<string, Point> }
  | { type: "resize"; id: string; box: Box }
  | { type: "update"; id: string; change: { label?: string; color?: string; collapsed?: boolean; text?: string } }
  /** The comment of a node; an empty text removes it. ``id``: of the comment, when it is new. */
  | { type: "comment"; id: string; node: string; text: string }
  | { type: "join"; member: string; group: string | null }
  /** Into the group it is over, if any. */
  | { type: "join-here"; member: string }
  | { type: "viewport"; viewport: Viewport }
  /** ``bindings``: every value it takes from somewhere else, when they change with it. */
  | { type: "config"; node: string; config: Record<string, unknown>; bindings?: Bindings }
  /** The name a node is shown with; an empty one gives it back its own. */
  | { type: "rename"; node: string; label: string }
  /** What to do when the node fails, over what it said. */
  | { type: "onError"; node: string; change: ErrorRule }
  /** Where its result may be kept; without a policy, where the workflow says. */
  | { type: "cache"; node: string; policy: string | undefined }
  /** Freeze a node at a table, or let it be computed again. */
  | { type: "snapshot"; node: string; snapshot: NodeSnapshot | undefined }
  /** Another version of what a node was made from, or another way to follow it; without ``component``, a copy. */
  | {
      type: "component"; node: string; config: Record<string, unknown>; component: NodeComponent | undefined;
      bindings?: Record<string, Binding>;
    }
  /** Where the value of ``target`` comes from. Without ``source`` it is written in the node again: ``value``, if any. */
  | { type: "bind"; node: string; target: string; source: Binding; }
  | { type: "unbind"; node: string; target: string; value?: unknown }
  /** Every parameter of the workflow. */
  | { type: "parameters"; parameters: Parameter[] }
  /** Another dataset for a source: what it kept of the one it had goes with it. */
  | { type: "source"; node: string; source: string }
  /** Another file for a source that reads one of its own. */
  | { type: "file"; node: string; path: string; fileType: string }
  | { type: "reorder"; edge: string; by: 1 | -1 };

/** The input of what is used when a node fails. */
export const FALLBACK = "fallback";

/** The kind of the nodes that take one value out of a table, and the port that gives it. */
export const VALUE = "value";
/** Where the values that other nodes give reach a node on the canvas. */
export const VALUES_IN = "values-in";

export const bindingsOf = (node: WorkflowNode): [string, Binding][] => Object.entries(node.bindings ?? {});

/** The values that nodes take from others, as connections: they are drawn, but are not among those of the document. */
export function valueLinks(document: WorkflowDocument): WorkflowEdge[] {
  return document.definition.nodes.flatMap((node) => bindingsOf(node).flatMap(([target, source]) => ("node" in source ? [{
    id: `value:${node.id}:${target}`, from: { node: source.node, port: source.port ?? VALUE }, to: { node: node.id, port: target },
  }] : [])));
}

/** Whether a node, or one inside it, takes a value from a parameter, by itself or in an expression. */
export const usesParameter = (node: WorkflowNode, id: string): boolean => bindingsOf(node).some(([, source]) =>
  ("parameter" in source ? source.parameter === id
    : "expression" in source && new RegExp(`(^|[^\\w"'\`])${id}($|[^\\w"'\`])`).test(source.expression)))
  || (variableOf(node) !== id && bodyOf(node).nodes.some((inner) => usesParameter(inner, id)));

/** Everything that makes a node wait for another. */
export const dependencies = (document: WorkflowDocument): WorkflowEdge[] =>
  [...document.definition.edges, ...valueLinks(document)];

/** Where a node without a saved position goes: a column of this width, a row of this height. */
const COLUMN = 260;
const ROW = 140;

/** A node that gives a snapshot instead of being computed. */
export const isFrozen = (node: WorkflowNode) => node.snapshot !== undefined;

export function newId(prefix: "n" | "e" | "a" | "g"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `${prefix}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** The ports of a node whose configuration does not say them yet: those of its kind or operation. */
function catalogPorts(node: WorkflowNode, catalog: WorkflowCatalog): NodePorts {
  if (node.kind === FOR_EACH) return loopPorts(node);
  const found = portsOfKind(node, catalog);
  if (node.kind === SWITCH) return { ...found, outputs: switchOutputs(node) };
  if (node.kind === ASSERT) return { ...found, inputs: [...found.inputs, ...referenceInputs(node)] };
  return found;
}

function portsOfKind(node: WorkflowNode, catalog: WorkflowCatalog): NodePorts {
  const kind = catalog.nodes.find((item) => item.kind === node.kind);
  const operation = kind?.operations?.find((item) => item.name === node.config.operation);
  return { inputs: operation?.inputs ?? kind?.inputs ?? [], outputs: operation?.outputs ?? kind?.outputs ?? [] };
}

/** The ports of a node, with any other that a connection of the document uses, so that every connection is drawn. */
export function portsOf(
  document: WorkflowDocument, node: WorkflowNode, graph: WorkflowGraph, catalog: WorkflowCatalog,
): NodePorts {
  const { inputs: known, outputs } = graph.ports[node.id] ?? catalogPorts(node, catalog);
  const alternative = node.on_error?.fallback === "connection" && !known.some((port) => port.name === FALLBACK);
  const inputs = alternative ? [...known, { name: FALLBACK, type: "dataset", required: true, variadic: false, min: 1 }] : known;
  const used = (ports: PortSpec[], names: string[]) => {
    const extra = [...new Set(names)].filter((name) => !ports.some((port) => port.name === name));
    return [...ports, ...extra.map((name) => ({ name, type: "dataset", required: false, variadic: false, min: 0 }))];
  };
  return {
    inputs: used(inputs, document.definition.edges.filter((edge) => edge.to.node === node.id).map((edge) => edge.to.port)),
    outputs: used(outputs, document.definition.edges.filter((edge) => edge.from.node === node.id).map((edge) => edge.from.port)),
  };
}

/** Rows by how far each node is from a source, for the nodes without a saved position. */
function layout(document: WorkflowDocument, missing: WorkflowNode[]): Record<string, Point> {
  const { nodes } = document.definition;
  const edges = dependencies(document);
  const depth = new Map(nodes.map((node) => [node.id, 0]));
  // as many passes as nodes reach the longest path, and stop on a cycle
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const edge of edges) {
      const from = depth.get(edge.from.node);
      const to = depth.get(edge.to.node);
      if (from !== undefined && to !== undefined && to < from + 1 && from + 1 < nodes.length) {
        depth.set(edge.to.node, from + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const columns = new Map<number, number>();
  return Object.fromEntries(missing.map((node) => {
    const row = depth.get(node.id) ?? 0;
    // a value goes beside the flow of the tables
    const column = Math.max(columns.get(row) ?? 0, node.kind === VALUE ? 1 : 0);
    columns.set(row, column + 1);
    return [node.id, { x: column * COLUMN, y: row * ROW }];
  }));
}

/** Where every node is drawn: the saved position, or one that follows the flow from top to bottom. */
export function positions(document: WorkflowDocument): Record<string, Point> {
  const saved = document.presentation?.positions ?? {};
  const placed = layout(document, document.definition.nodes.filter((node) => !saved[node.id]));
  return Object.fromEntries(document.definition.nodes.map((node) => [node.id, saved[node.id] ?? placed[node.id]]));
}

const byOrder = (a: WorkflowEdge, b: WorkflowEdge) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id);

/** The connections into the same input as ``edge``, in the order Core takes them. */
export function siblings(document: WorkflowDocument, edge: { node: string; port: string }): WorkflowEdge[] {
  return document.definition.edges
    .filter((item) => item.to.node === edge.node && item.to.port === edge.port)
    .sort(byOrder);
}

export const groupsOf = (document: WorkflowDocument): CanvasGroup[] => document.presentation?.groups ?? [];
export const annotationsOf = (document: WorkflowDocument): CanvasAnnotation[] => document.presentation?.annotations ?? [];

/** The annotations with a place on the canvas; comments belong to their node, other kinds are not drawn. */
export const notesOf = (document: WorkflowDocument) =>
  annotationsOf(document).filter((item) => item.type === "note" || item.type === "markdown");

export const commentOf = (document: WorkflowDocument, node: string): string =>
  annotationsOf(document).find((item) => item.type === "comment" && item.node === node)?.text ?? "";

const members = (group: CanvasGroup) => [...(group.nodes ?? []), ...(group.annotations ?? [])];

/** The group a node or a note is in. */
export const groupOf = (document: WorkflowDocument, id: string): CanvasGroup | undefined =>
  groupsOf(document).find((group) => members(group).includes(id));

/** Where the nodes and notes are and what they take, in the coordinates of the canvas. */
export function itemBoxes(document: WorkflowDocument): Record<string, Box> {
  const boxes: Record<string, Box> = {};
  const at = positions(document);
  for (const node of document.definition.nodes) boxes[node.id] = { ...at[node.id], ...SIZE.step, width: stepWidth(node) };
  notesOf(document).forEach((note, index) => {
    const size = note.size ?? SIZE[note.type as "note" | "markdown"];
    boxes[note.id] = { ...(note.position ?? { x: -(size.width + 40), y: index * ROW }), width: size.width, height: size.height };
  });
  return boxes;
}

function around(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x)) - PADDING;
  const y = Math.min(...boxes.map((box) => box.y)) - HEADER;
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) + PADDING - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) + PADDING - y,
  };
}

/** The frame of a group: its own, or the room its members take when it does not say it. */
export function groupBox(document: WorkflowDocument, group: CanvasGroup, items = itemBoxes(document)): Box {
  const inside = members(group).flatMap((id) => (items[id] ? [items[id]] : []));
  const room = inside.length ? around(inside) : { x: 0, y: 0, ...SIZE.group };
  const { x, y } = group.position ?? room;
  const { width, height } = group.size ?? room;
  return { x, y, width, height };
}

export function toFlow(
  document: WorkflowDocument, graph: WorkflowGraph, catalog: WorkflowCatalog,
): { nodes: FlowItem[]; edges: Edge[]; viewport?: Viewport } {
  const items = itemBoxes(document);
  const taken = new Set(document.definition.nodes.map((node) => node.id));
  const groups = groupsOf(document).filter((group) => !taken.has(group.id));
  const frames: Record<string, Box> = Object.fromEntries(groups.map((group) => [group.id, groupBox(document, group, items)]));
  /** Where an item is drawn: inside its group, hidden when that is collapsed. */
  const place = (id: string) => {
    const group = groups.find((item) => members(item).includes(id));
    if (!group) return { position: { x: items[id].x, y: items[id].y }, parentId: undefined, hidden: false };
    const frame = frames[group.id];
    return {
      position: { x: items[id].x - frame.x, y: items[id].y - frame.y },
      parentId: group.id,
      hidden: Boolean(group.collapsed),
    };
  };
  // a group goes before what is in it
  const drawnGroups: GroupFlowNode[] = groups.map((group) => ({
    id: group.id,
    type: "group",
    position: { x: frames[group.id].x, y: frames[group.id].y },
    width: frames[group.id].width,
    height: group.collapsed ? undefined : frames[group.id].height,
    data: { group, members: members(group).filter((id) => items[id]).length },
  }));
  const steps: StepFlowNode[] = document.definition.nodes.map((node) => ({
    id: node.id,
    type: "step",
    ...place(node.id),
    data: {
      node,
      ports: portsOf(document, node, graph, catalog),
      issues: graph.issues.filter((issue) => issue.node_id === node.id),
      comment: commentOf(document, node.id),
    },
  }));
  const notes: NoteFlowNode[] = notesOf(document)
    .filter((note) => !taken.has(note.id))
    .map((annotation) => ({
      id: annotation.id,
      type: "note",
      ...place(annotation.id),
      width: items[annotation.id].width,
      height: items[annotation.id].height,
      data: { annotation },
    }));
  /** The end of a connection, on the collapsed group that hides it. */
  const end = (node: string, handle: string, proxy: string) => {
    const group = groups.find((item) => item.collapsed && item.nodes?.includes(node));
    return group ? { node: group.id, handle: proxy } : { node, handle };
  };
  const frozen = new Set(document.definition.nodes.filter(isFrozen).map((node) => node.id));
  const edges: Edge[] = document.definition.edges.flatMap((edge) => {
    const together = siblings(document, edge.to);
    const source = end(edge.from.node, edge.from.port, GROUP_OUT);
    const target = end(edge.to.node, edge.to.port, GROUP_IN);
    if (source.node === target.node) return []; // inside a collapsed group
    return [{
      id: edge.id,
      source: source.node,
      sourceHandle: source.handle,
      target: target.node,
      targetHandle: target.handle,
      // which table goes first, when several go into one input
      label: together.length > 1 ? String(together.findIndex((item) => item.id === edge.id) + 1) : undefined,
      // dashed: used only when the node fails; faded: not used while the node gives a snapshot
      ...(edge.to.port === FALLBACK || frozen.has(edge.to.node) ? {
        style: {
          ...(edge.to.port === FALLBACK ? { strokeDasharray: "6 4" } : {}), ...(frozen.has(edge.to.node) ? { opacity: 0.4 } : {}),
        },
      } : {}),
    }];
  });
  // dotted: one value, and not a table
  for (const link of valueLinks(document)) {
    const source = end(link.from.node, link.from.port, GROUP_OUT);
    const target = end(link.to.node, VALUES_IN, GROUP_IN);
    if (source.node === target.node || !taken.has(link.from.node)) continue;
    edges.push({
      id: link.id, source: source.node, sourceHandle: source.handle, target: target.node, targetHandle: target.handle,
      label: link.to.port, style: { strokeDasharray: "2 4", ...(frozen.has(link.to.node) ? { opacity: 0.4 } : {}) },
    });
  }
  // later ones are drawn on top: a note never hides what runs
  return { nodes: [...drawnGroups, ...notes, ...steps], edges, viewport: document.presentation?.viewport };
}

function presented(document: WorkflowDocument, change: WorkflowDocument["presentation"]): WorkflowDocument {
  return { ...document, presentation: { ...document.presentation, ...change } };
}

function defined(document: WorkflowDocument, change: Partial<WorkflowDocument["definition"]>): WorkflowDocument {
  return { ...document, definition: { ...document.definition, ...change } };
}

const rounded = (point: Point): Point => ({ x: Math.round(point.x), y: Math.round(point.y) });
const roundedBox = (box: Box) => ({
  position: rounded(box),
  size: { width: Math.round(box.width), height: Math.round(box.height) },
});
const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** The first group, open and drawn last, whose frame holds the middle of ``box``; the one it is in comes first. */
function groupAt(groups: CanvasGroup[], frames: Record<string, Box>, box: Box, current?: string): string | undefined {
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const holds = groups.filter((group) => {
    const frame = frames[group.id];
    return !group.collapsed && x >= frame.x && x <= frame.x + frame.width && y >= frame.y && y <= frame.y + frame.height;
  });
  return holds.find((group) => group.id === current)?.id ?? holds.at(-1)?.id;
}

/** ``group`` with ``id`` among its members or without it; ``kind``: of what ``id`` names. */
function withMember(group: CanvasGroup, id: string, kind: "nodes" | "annotations", wanted: boolean): CanvasGroup {
  const has = Boolean(group[kind]?.includes(id));
  if (has === wanted) return group;
  return { ...group, [kind]: wanted ? [...(group[kind] ?? []), id] : group[kind]!.filter((item) => item !== id) };
}

const kindOf = (document: WorkflowDocument, id: string) =>
  document.definition.nodes.some((node) => node.id === id) ? "nodes" as const : "annotations" as const;

/** ``document`` with its annotations placed where ``at`` says. */
function placeNotes(annotations: CanvasAnnotation[], at: Record<string, Point>): CanvasAnnotation[] {
  return annotations.map((item) => (at[item.id] ? { ...item, position: at[item.id] } : item));
}

function move(document: WorkflowDocument, wanted: Record<string, Point>): WorkflowDocument {
  const items = itemBoxes(document);
  const groups = groupsOf(document);
  const frames: Record<string, Box> = Object.fromEntries(groups.map((group) => [group.id, groupBox(document, group, items)]));
  const places: Record<string, Point> = {};
  const framed: Record<string, Box> = {};
  // groups first: their members go with them, wherever else they were said to be
  for (const group of groups) {
    const to = wanted[group.id] && rounded(wanted[group.id]);
    const frame = frames[group.id];
    if (!to || (to.x === frame.x && to.y === frame.y)) continue;
    framed[group.id] = { ...frame, ...to };
    for (const id of members(group)) {
      if (items[id]) places[id] = { x: items[id].x + to.x - frame.x, y: items[id].y + to.y - frame.y };
    }
  }
  const alone = Object.entries(wanted).filter(([id, point]) => {
    if (!items[id] || places[id]) return false;
    const to = rounded(point);
    return to.x !== items[id].x || to.y !== items[id].y;
  });
  if (!alone.length && !Object.keys(framed).length) return document;
  let next = groups.map((group) => (framed[group.id] ? { ...group, ...roundedBox(framed[group.id]) } : group));
  const now = { ...frames, ...framed };
  for (const [id, point] of alone) {
    places[id] = rounded(point);
    const current = groups.find((group) => members(group).includes(id))?.id;
    const target = groupAt(groups, now, { ...items[id], ...places[id] }, current);
    next = next.map((group) => {
      const changed = withMember(group, id, kindOf(document, id), group.id === target);
      // a group without a frame of its own keeps the one it had, so that it does not follow what leaves it
      return group.id === current || group.id === target ? { ...changed, ...roundedBox(now[group.id]) } : changed;
    });
  }
  const at = positions(document);
  const moved = Object.fromEntries(Object.entries(places).filter(([id]) => at[id]));
  const change: WorkflowDocument["presentation"] = {};
  if (Object.keys(moved).length) change.positions = { ...at, ...moved };
  if (Object.keys(places).some((id) => !at[id])) change.annotations = placeNotes(annotationsOf(document), places);
  if (!same(next, groups)) change.groups = next;
  return presented(document, change);
}

/** ``member`` in the group ``target`` (or in none): the frame grows to hold it, or it is put beside the one it leaves. */
function join(document: WorkflowDocument, member: string, target: string | null): WorkflowDocument {
  const items = itemBoxes(document);
  const groups = groupsOf(document);
  const current = groups.find((group) => members(group).includes(member));
  if (!items[member] || (current?.id ?? null) === target) return document;
  const kind = kindOf(document, member);
  const next = groups.map((group) => {
    const changed = withMember(group, member, kind, group.id === target);
    if (group.id === current?.id) return { ...changed, ...roundedBox(groupBox(document, group, items)) };
    if (group.id !== target) return changed;
    const frame = groupBox(document, group, items);
    const needed = around([items[member]]);
    const x = Math.min(frame.x, needed.x);
    const y = Math.min(frame.y, needed.y);
    return {
      ...changed,
      ...roundedBox({
        x,
        y,
        width: Math.max(frame.x + frame.width, needed.x + needed.width) - x,
        height: Math.max(frame.y + frame.height, needed.y + needed.height) - y,
      }),
    };
  });
  const result = presented(document, { groups: next });
  if (target !== null || !current) return result;
  const frame = groupBox(document, current, items);
  const beside = { x: frame.x + frame.width + PADDING, y: items[member].y };
  return kind === "nodes"
    ? presented(result, { positions: { ...positions(document), [member]: beside } })
    : presented(result, { annotations: placeNotes(annotationsOf(document), { [member]: beside }) });
}

/** A new node or note, taken by the group it is put on. */
function joinWhereItIs(document: WorkflowDocument, id: string): WorkflowDocument {
  const items = itemBoxes(document);
  const groups = groupsOf(document);
  if (!items[id]) return document;
  const frames = Object.fromEntries(groups.map((group) => [group.id, groupBox(document, group, items)]));
  const target = groupAt(groups, frames, items[id]);
  if (!target) return document;
  const kind = kindOf(document, id);
  return presented(document, {
    groups: groups.map((group) => (group.id === target
      ? { ...withMember(group, id, kind, true), ...roundedBox(frames[group.id]) }
      : group)),
  });
}

function addGroup(
  document: WorkflowDocument, edit: Extract<GraphEdit, { type: "addGroup" }>,
): WorkflowDocument {
  const items = itemBoxes(document);
  for (const [id, height] of Object.entries(edit.heights ?? {})) {
    if (items[id]) items[id] = { ...items[id], height };
  }
  const chosen = edit.members.filter((id) => items[id]);
  const inside = (kind: "nodes" | "annotations") => chosen.filter((id) => kindOf(document, id) === kind);
  const box = chosen.length ? around(chosen.map((id) => items[id])) : { ...(edit.position ?? { x: 0, y: 0 }), ...SIZE.group };
  const made: CanvasGroup = { id: edit.id, label: edit.label, color: "gray", ...roundedBox(box), nodes: inside("nodes") };
  if (inside("annotations").length) made.annotations = inside("annotations");
  // a thing is in one group at most
  const others = groupsOf(document).map((group) => {
    if (!members(group).some((id) => chosen.includes(id))) return group;
    const left = chosen.reduce((found, id) => withMember(found, id, kindOf(document, id), false), group);
    return { ...left, ...roundedBox(groupBox(document, group, items)) };
  });
  return presented(document, { groups: [...others, made] });
}

function remove(document: WorkflowDocument, ids: string[], links: string[]): WorkflowDocument {
  const { nodes, edges } = document.definition;
  const gone = new Set(ids);
  const keptNodes = nodes.filter((node) => !gone.has(node.id));
  const removed = new Set(nodes.filter((node) => gone.has(node.id)).map((node) => node.id));
  const keptEdges = edges.filter((edge) => !links.includes(edge.id) && !removed.has(edge.from.node) && !removed.has(edge.to.node));
  let next = document;
  if (removed.size || keptEdges.length !== edges.length) next = defined(document, { nodes: keptNodes, edges: keptEdges });
  // a value from a node that goes stays asked for, and the graph says it: without it, a name would be taken for a column
  for (const link of valueLinks(next)) {
    if (links.includes(link.id)) next = applyGraphEdit(next, { type: "unbind", node: link.to.node, target: link.to.port });
  }
  const saved = document.presentation?.positions;
  if (saved && Object.keys(saved).some((id) => removed.has(id))) {
    next = presented(next, { positions: Object.fromEntries(Object.entries(saved).filter(([id]) => !removed.has(id))) });
  }
  const drawn = document.presentation?.inside;
  if (drawn && Object.keys(drawn).some((id) => removed.has(id))) {
    next = presented(next, { inside: Object.fromEntries(Object.entries(drawn).filter(([id]) => !removed.has(id))) });
  }
  const annotations = annotationsOf(document);
  const keptNotes = annotations.filter((item) => !gone.has(item.id) && !(item.type === "comment" && removed.has(item.node ?? "")));
  if (keptNotes.length !== annotations.length) next = presented(next, { annotations: keptNotes });
  const groups = groupsOf(document);
  const keptGroups = groups
    .filter((group) => !gone.has(group.id))
    .map((group) => members(group).filter((id) => gone.has(id)).reduce(
      (found, id) => withMember(found, id, found.nodes?.includes(id) ? "nodes" : "annotations", false), group,
    ));
  if (!same(keptGroups, groups)) next = presented(next, { groups: keptGroups });
  return next;
}

/** A node's comment set to ``text``; none when it is empty. */
function comment(document: WorkflowDocument, id: string, node: string, text: string): WorkflowDocument {
  if (!document.definition.nodes.some((item) => item.id === node)) return document;
  const annotations = annotationsOf(document);
  const found = annotations.find((item) => item.type === "comment" && item.node === node);
  if (!text.trim()) {
    return found ? presented(document, { annotations: annotations.filter((item) => item !== found) }) : document;
  }
  if (found?.text === text) return document;
  return presented(document, {
    annotations: found
      ? annotations.map((item) => (item === found ? { ...item, text } : item))
      : [...annotations, { id, type: "comment", node, text }],
  });
}

/** A group or a note with ``change``. */
function update(
  document: WorkflowDocument, id: string, change: Extract<GraphEdit, { type: "update" }>["change"],
): WorkflowDocument {
  const differs = (item: Record<string, unknown>) =>
    Object.entries(change).some(([key, value]) => (item[key] ?? (key === "collapsed" ? false : "")) !== value);
  const group = groupsOf(document).find((item) => item.id === id);
  if (group) {
    if (!differs(group)) return document;
    // a collapsed group keeps the frame it had
    const changed = { ...group, ...roundedBox(groupBox(document, group)), ...change };
    return presented(document, { groups: groupsOf(document).map((item) => (item === group ? changed : item)) });
  }
  const note = annotationsOf(document).find((item) => item.id === id);
  if (!note || !differs(note)) return document;
  return presented(document, {
    annotations: annotationsOf(document).map((item) => (item === note ? { ...note, ...change } : item)),
  });
}

function resize(document: WorkflowDocument, id: string, box: Box): WorkflowDocument {
  const change = roundedBox(box);
  const items = itemBoxes(document);
  const group = groupsOf(document).find((item) => item.id === id);
  const current = group ? groupBox(document, group, items) : items[id];
  if (!current || same(roundedBox(current), change)) return document;
  return group
    ? presented(document, { groups: groupsOf(document).map((item) => (item === group ? { ...item, ...change } : item)) })
    : presented(document, {
        annotations: annotationsOf(document).map((item) => (item.id === id ? { ...item, ...change } : item)),
      });
}

/** The rule of a node with ``change``, without what says nothing: no rule at all when nothing is left. */
function onError(document: WorkflowDocument, id: string, change: ErrorRule): WorkflowDocument {
  const node = document.definition.nodes.find((item) => item.id === id);
  if (!node) return document;
  const rule: ErrorRule = { ...node.on_error, ...change };
  if (!rule.retries) for (const key of ["retries", "wait_seconds", "safe_to_repeat"]) delete rule[key];
  if (!rule.safe_to_repeat) delete rule.safe_to_repeat;
  if (!rule.fallback) delete rule.fallback;
  if (same(rule, node.on_error ?? {})) return document;
  const { on_error: _, ...plain } = node;
  const changed = (Object.keys(rule).length ? { ...plain, on_error: rule } : plain) as WorkflowNode;
  const { nodes, edges } = document.definition;
  return defined(document, {
    nodes: nodes.map((item) => (item === node ? changed : item)),
    // its port goes with it
    ...(rule.fallback === "connection" ? {}
      : { edges: edges.filter((edge) => edge.to.node !== id || edge.to.port !== FALLBACK) }),
  });
}

/** ``document`` with ``edit`` made to it; the same object when the edit changes nothing. */
export function applyGraphEdit(document: WorkflowDocument, edit: GraphEdit): WorkflowDocument {
  const { nodes, edges } = document.definition;
  switch (edit.type) {
    case "addNode": {
      const node: WorkflowNode = {
        id: edit.id, kind: edit.kind, ...(edit.label ? { label: edit.label } : {}), config: edit.config,
        ...(edit.snapshot ? { snapshot: edit.snapshot } : {}),
        ...(edit.component ? { component: edit.component } : {}),
        ...(edit.bindings && Object.keys(edit.bindings).length ? { bindings: edit.bindings } : {}),
      };
      return joinWhereItIs(presented(defined(document, { nodes: [...nodes, node] }), {
        positions: { ...positions(document), [edit.id]: rounded(edit.position) },
      }), edit.id);
    }
    case "addAnnotation": {
      const note: CanvasAnnotation = {
        id: edit.id, type: edit.annotationType, text: "", color: edit.annotationType === "note" ? "amber" : "gray",
        position: rounded(edit.position), size: { ...SIZE[edit.annotationType] },
      };
      return joinWhereItIs(presented(document, { annotations: [...annotationsOf(document), note] }), edit.id);
    }
    case "addGroup":
      return addGroup(document, edit);
    case "move":
      return move(document, edit.positions);
    case "resize":
      return resize(document, edit.id, edit.box);
    case "update":
      return update(document, edit.id, edit.change);
    case "comment":
      return comment(document, edit.id, edit.node, edit.text);
    case "join":
      return join(document, edit.member, edit.group);
    case "join-here":
      return joinWhereItIs(document, edit.member);
    case "remove":
      return remove(document, edit.nodes, edit.edges);
    case "connect": {
      const from = { node: edit.source, port: edit.sourcePort };
      const to = { node: edit.target, port: edit.targetPort };
      const into = siblings(document, to);
      const repeated = into.some((edge) => edge.from.node === from.node && edge.from.port === from.port);
      if (repeated && !edit.ordered) return document;
      const edge: WorkflowEdge = { id: edit.id, from, to };
      if (edit.ordered) edge.order = into.length ? Math.max(...into.map((item) => item.order ?? 0)) + 1 : 0;
      return defined(document, { edges: [...edges, edge] });
    }
    case "viewport": {
      const viewport = { ...rounded(edit.viewport), zoom: Math.round(edit.viewport.zoom * 1000) / 1000 };
      const current = document.presentation?.viewport;
      if (current && current.x === viewport.x && current.y === viewport.y && current.zoom === viewport.zoom) return document;
      return presented(document, { viewport });
    }
    case "config": {
      const node = nodes.find((item) => item.id === edit.node);
      if (!node) return document;
      if (same(node.config, edit.config) && (!edit.bindings || same(node.bindings ?? {}, edit.bindings))) return document;
      const { bindings: _, ...plain } = node;
      const changed = (!edit.bindings ? { ...node, config: edit.config } : {
        ...plain, config: edit.config, ...(Object.keys(edit.bindings).length ? { bindings: edit.bindings } : {}),
      }) as WorkflowNode;
      const replaced = nodes.map((item) => (item === node ? changed : item));
      if (node.kind === FOR_EACH) return defined(document, { nodes: replaced, edges: intoLoop(node, changed, edges) });
      // the connections of a case go with it
      const gone = node.kind === SWITCH ? casesOf(node).filter((item) => !casesOf(changed).some((other) => other.id === item.id))
        .map((item) => casePort(item.id)) : [];
      // and those of a table that no rule compares with any more, unless it only has another name
      const names = (item: WorkflowNode) => (item.kind === ASSERT ? referenceInputs(item).map((port) => port.name) : []);
      const lost = names(node).filter((name) => !names(changed).includes(name));
      const fresh = names(changed).filter((name) => !names(node).includes(name));
      const renamed = lost.length === 1 && fresh.length === 1;
      return defined(document, {
        nodes: replaced,
        ...(gone.length || lost.length ? {
          edges: edges.filter((edge) => !(edge.from.node === node.id && gone.includes(edge.from.port))).flatMap((edge) => (
            edge.to.node !== node.id || !lost.includes(edge.to.port) ? [edge]
              : renamed ? [{ ...edge, to: { ...edge.to, port: fresh[0] } }] : [])),
        } : {}),
      });
    }
    case "rename": {
      const label = edit.label.trim();
      const node = nodes.find((item) => item.id === edit.node);
      if (!node || (node.label ?? "") === label) return document;
      const { label: _, ...plain } = node;
      return defined(document, {
        nodes: nodes.map((item) => (item === node ? (label ? { ...node, label } : plain as WorkflowNode) : item)),
      });
    }
    case "onError":
      return onError(document, edit.node, edit.change);
    case "cache": {
      const node = nodes.find((item) => item.id === edit.node);
      if (!node || node.cache === edit.policy) return document;
      const { cache: _, ...plain } = node;
      return defined(document, {
        nodes: nodes.map((item) => (item === node
          ? (edit.policy ? { ...node, cache: edit.policy } : plain as WorkflowNode) : item)),
      });
    }
    case "snapshot": {
      const node = nodes.find((item) => item.id === edit.node);
      if (!node || same(node.snapshot, edit.snapshot)) return document;
      const { snapshot: _, ...live } = node;
      const changed = (edit.snapshot ? { ...node, snapshot: edit.snapshot } : live) as WorkflowNode;
      return defined(document, { nodes: nodes.map((item) => (item === node ? changed : item)) });
    }
    case "component": {
      const node = nodes.find((item) => item.id === edit.node);
      const bindings = edit.bindings ?? node?.bindings ?? {};
      if (!node || (same(node.component, edit.component) && same(node.config, edit.config)
        && same(node.bindings ?? {}, bindings))) return document;
      const { component: _, bindings: __, ...plain } = node;
      const changed = {
        ...plain, config: edit.config, ...(edit.component ? { component: edit.component } : {}),
        ...(Object.keys(bindings).length ? { bindings } : {}),
      } as WorkflowNode;
      return defined(document, { nodes: nodes.map((item) => (item === node ? changed : item)) });
    }
    case "bind":
    case "unbind": {
      const node = nodes.find((item) => item.id === edit.node);
      if (!node) return document;
      const { [edit.target]: current, ...others } = node.bindings ?? {};
      if (edit.type === "unbind" ? current === undefined : same(current, edit.source)) return document;
      const bindings = edit.type === "bind" ? { ...node.bindings, [edit.target]: edit.source } : others;
      const { [edit.target]: written, ...parameters } = parametersOf(node);
      const { bindings: _, ...plain } = node;
      const changed = { ...plain, ...(Object.keys(bindings).length ? { bindings } : {}) } as WorkflowNode;
      // it is in one place only
      if (edit.type === "bind" && written !== undefined) changed.config = withParameters(node, parameters);
      if (edit.type === "unbind" && edit.value !== undefined) {
        changed.config = withParameters(node, { ...parametersOf(node), [edit.target]: edit.value });
      }
      return defined(document, { nodes: nodes.map((item) => (item === node ? changed : item)) });
    }
    case "parameters": {
      if (same(document.definition.parameters ?? [], edit.parameters)) return document;
      return defined(document, { parameters: edit.parameters });
    }
    case "source": {
      const node = nodes.find((item) => item.id === edit.node);
      if (!node || node.config.source === edit.source) return document;
      const { snapshot: _, ...live } = node;
      const { state, ...config } = node.config;
      const kept = typeof state === "string" ? { state } : {}; // a step is of the history of the other one
      return defined(document, {
        nodes: nodes.map((item) => (item === node
          ? { ...live, config: { ...config, ...kept, source: edit.source } } as WorkflowNode : item)),
      });
    }
    case "file": {
      const node = nodes.find((item) => item.id === edit.node);
      if (!node) return document;
      const { snapshot: _, ...live } = node;
      const before = node.config.definition as Record<string, unknown> | undefined;
      const { sha256: _hash, ...kept } = before ?? {};
      const definition = {
        ...kept, path: edit.path, file_type: edit.fileType,
        // how it is read is of its type of file
        ...(before?.file_type === edit.fileType ? {} : { read_options: {} }),
      };
      const { state, ...config } = node.config;
      // without a file it had no steps of its own: a step is of the dataset it was of
      const history = before || typeof state === "string" ? { ...(state === undefined ? {} : { state }) } : {};
      return defined(document, {
        nodes: nodes.map((item) => (item === node ? { ...live, config: { ...config, ...history, definition } } as WorkflowNode : item)),
      });
    }
    case "reorder": {
      const moving = edges.find((edge) => edge.id === edit.edge);
      if (!moving) return document;
      const order = siblings(document, moving.to).map((edge) => edge.id);
      const from = order.indexOf(edit.edge);
      const to = from + edit.by;
      if (to < 0 || to >= order.length) return document;
      [order[from], order[to]] = [order[to], order[from]];
      return defined(document, {
        edges: edges.map((edge) => (order.includes(edge.id) ? { ...edge, order: order.indexOf(edge.id) } : edge)),
      });
    }
  }
}
