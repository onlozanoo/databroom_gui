/**
 * Between a Core workflow document, the only truth of what runs, and what the canvas draws. The changes made on the
 * canvas are edits of the document: nothing of the canvas library is kept in it.
 */
import type { Edge, Node } from "@xyflow/react";

import type {
  GraphIssue, NodePorts, PortSpec, WorkflowCatalog, WorkflowDocument, WorkflowEdge, WorkflowGraph, WorkflowNode,
} from "../../api/workflows";

export interface Point {
  x: number;
  y: number;
}

export interface Viewport extends Point {
  zoom: number;
}

export type FlowNodeData = { node: WorkflowNode; ports: NodePorts; issues: GraphIssue[] };
export type FlowNode = Node<FlowNodeData, "step">;

export type GraphEdit =
  | { type: "addNode"; id: string; kind: string; config: Record<string, unknown>; position: Point }
  | {
      type: "connect"; id: string; source: string; sourcePort: string; target: string; targetPort: string;
      /** The input is variadic: the connection takes the next order. */
      ordered: boolean;
    }
  | { type: "remove"; nodes: string[]; edges: string[] }
  | { type: "move"; positions: Record<string, Point> }
  | { type: "viewport"; viewport: Viewport }
  | { type: "config"; node: string; config: Record<string, unknown> }
  | { type: "reorder"; edge: string; by: 1 | -1 };

/** Where a node without a saved position goes: a column of this width, a row of this height. */
const COLUMN = 260;
const ROW = 140;

export function newId(prefix: "n" | "e"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `${prefix}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** The ports of a node whose configuration does not say them yet: those of its kind or operation. */
function catalogPorts(node: WorkflowNode, catalog: WorkflowCatalog): NodePorts {
  const kind = catalog.nodes.find((item) => item.kind === node.kind);
  const operation = kind?.operations?.find((item) => item.name === node.config.operation);
  return { inputs: operation?.inputs ?? kind?.inputs ?? [], outputs: operation?.outputs ?? kind?.outputs ?? [] };
}

/** The ports of a node, with any other that a connection of the document uses, so that every connection is drawn. */
export function portsOf(
  document: WorkflowDocument, node: WorkflowNode, graph: WorkflowGraph, catalog: WorkflowCatalog,
): NodePorts {
  const { inputs, outputs } = graph.ports[node.id] ?? catalogPorts(node, catalog);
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
  const { nodes, edges } = document.definition;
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
    const column = columns.get(row) ?? 0;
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

export function toFlow(
  document: WorkflowDocument, graph: WorkflowGraph, catalog: WorkflowCatalog,
): { nodes: FlowNode[]; edges: Edge[]; viewport?: Viewport } {
  const at = positions(document);
  const nodes: FlowNode[] = document.definition.nodes.map((node) => ({
    id: node.id,
    type: "step",
    position: { ...at[node.id] },
    data: {
      node,
      ports: portsOf(document, node, graph, catalog),
      issues: graph.issues.filter((issue) => issue.node_id === node.id),
    },
  }));
  const edges: Edge[] = document.definition.edges.map((edge) => {
    const together = siblings(document, edge.to);
    return {
      id: edge.id,
      source: edge.from.node,
      sourceHandle: edge.from.port,
      target: edge.to.node,
      targetHandle: edge.to.port,
      // which table goes first, when several go into one input
      label: together.length > 1 ? String(together.findIndex((item) => item.id === edge.id) + 1) : undefined,
    };
  });
  return { nodes, edges, viewport: document.presentation?.viewport };
}

function presented(document: WorkflowDocument, change: WorkflowDocument["presentation"]): WorkflowDocument {
  return { ...document, presentation: { ...document.presentation, ...change } };
}

function defined(document: WorkflowDocument, change: Partial<WorkflowDocument["definition"]>): WorkflowDocument {
  return { ...document, definition: { ...document.definition, ...change } };
}

const rounded = (point: Point): Point => ({ x: Math.round(point.x), y: Math.round(point.y) });

/** ``document`` with ``edit`` made to it; the same object when the edit changes nothing. */
export function applyGraphEdit(document: WorkflowDocument, edit: GraphEdit): WorkflowDocument {
  const { nodes, edges } = document.definition;
  switch (edit.type) {
    case "addNode": {
      const node: WorkflowNode = { id: edit.id, kind: edit.kind, config: edit.config };
      return presented(defined(document, { nodes: [...nodes, node] }), {
        positions: { ...positions(document), [edit.id]: rounded(edit.position) },
      });
    }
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
    case "remove": {
      const gone = new Set(edit.nodes);
      const kept = edges.filter((edge) => !edit.edges.includes(edge.id) && !gone.has(edge.from.node) && !gone.has(edge.to.node));
      if (!gone.size && kept.length === edges.length) return document;
      const next = defined(document, { nodes: nodes.filter((node) => !gone.has(node.id)), edges: kept });
      const saved = document.presentation?.positions;
      if (!gone.size || !saved) return next;
      return presented(next, { positions: Object.fromEntries(Object.entries(saved).filter(([id]) => !gone.has(id))) });
    }
    case "move": {
      const current = positions(document);
      const moved = Object.entries(edit.positions)
        .filter(([id]) => current[id])
        .map(([id, point]) => [id, rounded(point)] as const)
        .filter(([id, point]) => point.x !== current[id].x || point.y !== current[id].y);
      if (!moved.length) return document;
      return presented(document, { positions: { ...current, ...Object.fromEntries(moved) } });
    }
    case "viewport": {
      const viewport = { ...rounded(edit.viewport), zoom: Math.round(edit.viewport.zoom * 1000) / 1000 };
      const current = document.presentation?.viewport;
      if (current && current.x === viewport.x && current.y === viewport.y && current.zoom === viewport.zoom) return document;
      return presented(document, { viewport });
    }
    case "config":
      return defined(document, {
        nodes: nodes.map((node) => (node.id === edit.node ? { ...node, config: edit.config } : node)),
      });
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
