import { describe, expect, it } from "vitest";

import type { WorkflowCatalog, WorkflowDocument, WorkflowGraph } from "../../api/workflows";
import { applyGraphEdit, newId, positions, toFlow, type StepFlowNode } from "./graphAdapter";

const PORT = { type: "dataset", required: true, variadic: false, min: 1 };
const CATALOG: WorkflowCatalog = {
  port_types: [{ name: "dataset", accepts: ["dataset"] }],
  nodes: [
    { kind: "source", inputs: [], outputs: [{ ...PORT, name: "dataset" }] },
    { kind: "operation", operations: [{ name: "filter_rows", params: ["where", "keep"], inputs: [{ ...PORT, name: "input" }], outputs: [{ ...PORT, name: "result" }] }] },
    {
      kind: "combine",
      operations: [{ name: "concat", params: ["how"], inputs: [{ ...PORT, name: "inputs", variadic: true, min: 2 }], outputs: [{ ...PORT, name: "result" }] }],
    },
    { kind: "output", inputs: [{ ...PORT, name: "input" }], outputs: [] },
  ],
};
const NO_GRAPH: WorkflowGraph = { issues: [], ports: {}, untrusted: [] };

/** Two sources into a concat, then an output; with keys this version does not know. */
function document(): WorkflowDocument {
  return {
    format: "databroom-workflow",
    version: 1,
    id: "wf_1",
    name: "Monthly",
    definition: {
      parameters: [],
      nodes: [
        { id: "a", kind: "source", config: { source: "loans" } },
        { id: "b", kind: "source", config: { source: "clients" } },
        { id: "c", kind: "combine", config: { operation: "concat" }, note: "kept" },
        { id: "d", kind: "output", config: { name: "all" } },
      ],
      edges: [
        { id: "ac", from: { node: "a", port: "dataset" }, to: { node: "c", port: "inputs" }, order: 0 },
        { id: "bc", from: { node: "b", port: "dataset" }, to: { node: "c", port: "inputs" }, order: 1 },
        { id: "cd", from: { node: "c", port: "result" }, to: { node: "d", port: "input" } },
      ],
    },
    presentation: { positions: { a: { x: 0, y: 0 }, b: { x: 260, y: 0 }, c: { x: 100, y: 140 }, d: { x: 100, y: 280 } }, groups: [] },
    future: { flag: true },
  };
}

describe("toFlow", () => {
  it("keeps the ids, the ports and the positions of the document", () => {
    const flow = toFlow(document(), NO_GRAPH, CATALOG);
    expect(flow.nodes.map((node) => [node.id, node.position.x, node.position.y])).toEqual([
      ["a", 0, 0], ["b", 260, 0], ["c", 100, 140], ["d", 100, 280],
    ]);
    expect((flow.nodes[2] as StepFlowNode).data.ports.inputs.map((port) => port.name)).toEqual(["inputs"]);
    expect(flow.edges.map((edge) => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle, edge.label]))
      .toEqual([
        ["ac", "a", "dataset", "c", "inputs", "1"],
        ["bc", "b", "dataset", "c", "inputs", "2"],
        ["cd", "c", "result", "d", "input", undefined],
      ]);
    expect(flow.viewport).toBeUndefined();
  });

  it("takes the ports Core says over the ones of the catalog, and draws every port a connection uses", () => {
    const graph: WorkflowGraph = {
      issues: [{ code: "workflow_invalid_config", message: "x", node_id: "c", edge_id: null }],
      ports: { a: { inputs: [], outputs: [{ ...PORT, name: "dataset" }] } },
      untrusted: [],
    };
    const changed = document();
    changed.definition.edges.push({ id: "bd", from: { node: "b", port: "dataset" }, to: { node: "d", port: "ref:other" } });
    const flow = toFlow(changed, graph, CATALOG);
    expect((flow.nodes[3] as StepFlowNode).data.ports.inputs.map((port) => port.name)).toEqual(["input", "ref:other"]);
    expect((flow.nodes[2] as StepFlowNode).data.issues).toHaveLength(1);
  });

  it("lays out a document without positions from top to bottom, in the order the data flows", () => {
    const bare = document();
    delete bare.presentation;
    const found = positions(bare);
    expect(found.a.y).toBe(found.b.y);
    expect(found.a.x).not.toBe(found.b.x);
    expect(found.c.y).toBeGreaterThan(found.a.y);
    expect(found.d.y).toBeGreaterThan(found.c.y);
  });

  it("lays out a graph with a cycle instead of going round it", () => {
    const loop = document();
    delete loop.presentation;
    loop.definition.edges.push({ id: "dc", from: { node: "d", port: "result" }, to: { node: "c", port: "inputs" } });
    expect(Object.keys(positions(loop))).toEqual(["a", "b", "c", "d"]);
  });
});

describe("applyGraphEdit", () => {
  it("moving a node changes its position only: what runs stays as it was", () => {
    const before = document();
    const after = applyGraphEdit(before, { type: "move", positions: { c: { x: 300.4, y: 160.6 } } });
    expect(after.definition).toEqual(before.definition);
    expect(after.presentation!.positions!.c).toEqual({ x: 300, y: 161 });
    expect(after.presentation!.groups).toEqual([]);
    expect(after.future).toEqual({ flag: true });
    expect(before).toEqual(document()); // nothing is changed in place
  });

  it("is the same document when nothing changes", () => {
    const same = document();
    expect(applyGraphEdit(same, { type: "move", positions: { a: { x: 0, y: 0 } } })).toBe(same);
    expect(applyGraphEdit(same, { type: "remove", nodes: [], edges: [] })).toBe(same);
    expect(applyGraphEdit(same, {
      type: "connect", id: "new", source: "c", sourcePort: "result", target: "d", targetPort: "input", ordered: false,
    })).toBe(same);
    expect(applyGraphEdit(same, { type: "reorder", edge: "ac", by: -1 })).toBe(same);
  });

  it("adds a node where it is put, keeping the others where they were drawn", () => {
    const bare = document();
    delete bare.presentation;
    const drawn = positions(bare);
    const after = applyGraphEdit(bare, { type: "addNode", id: "e", kind: "output", config: { name: "more" }, position: { x: 5, y: 7 } });
    expect(after.definition.nodes.at(-1)).toEqual({ id: "e", kind: "output", config: { name: "more" } });
    expect(after.presentation!.positions).toEqual({ ...drawn, e: { x: 5, y: 7 } });
  });

  it("gives each connection into a variadic input the next order", () => {
    const after = applyGraphEdit(document(), {
      type: "connect", id: "new", source: "a", sourcePort: "dataset", target: "c", targetPort: "inputs", ordered: true,
    });
    // the same source can go in twice: concatenating a table with itself
    expect(after.definition.edges.at(-1)).toEqual({
      id: "new", from: { node: "a", port: "dataset" }, to: { node: "c", port: "inputs" }, order: 2,
    });
  });

  it("removes nodes with their connections and positions", () => {
    const after = applyGraphEdit(document(), { type: "remove", nodes: ["c"], edges: [] });
    expect(after.definition.nodes.map((node) => node.id)).toEqual(["a", "b", "d"]);
    expect(after.definition.edges).toEqual([]);
    expect(Object.keys(after.presentation!.positions!)).toEqual(["a", "b", "d"]);
    const one = applyGraphEdit(document(), { type: "remove", nodes: [], edges: ["bc"] });
    expect(one.definition.edges.map((edge) => edge.id)).toEqual(["ac", "cd"]);
  });

  it("changes the order of the inputs of a variadic port", () => {
    const after = applyGraphEdit(document(), { type: "reorder", edge: "bc", by: -1 });
    expect(toFlow(after, NO_GRAPH, CATALOG).edges.slice(0, 2).map((edge) => [edge.id, edge.label]))
      .toEqual([["ac", "2"], ["bc", "1"]]);
  });

  it("sets the configuration of a node and the viewport", () => {
    const named = applyGraphEdit(document(), { type: "config", node: "d", config: { name: "total" } });
    expect(named.definition.nodes[3]).toEqual({ id: "d", kind: "output", config: { name: "total" } });
    const moved = applyGraphEdit(named, { type: "viewport", viewport: { x: 1.234, y: 2, zoom: 1.23456 } });
    expect(moved.presentation!.viewport).toEqual({ x: 1, y: 2, zoom: 1.235 });
    expect(toFlow(moved, NO_GRAPH, CATALOG).viewport).toEqual({ x: 1, y: 2, zoom: 1.235 });
  });

  it("makes ids that do not repeat", () => {
    const made = new Set(Array.from({ length: 200 }, () => newId("n")));
    expect(made.size).toBe(200);
    expect([...made][0]).toMatch(/^n_[0-9a-f]{12}$/);
  });
});
