import { describe, expect, it } from "vitest";

import type { WorkflowCatalog, WorkflowDocument, WorkflowGraph } from "../../api/workflows";
import { copyItems, pasteItems } from "./clipboard";
import { applyGraphEdit, commentOf, groupBox, groupOf, itemBoxes, positions, SIZE, toFlow } from "./graphAdapter";

const NO_GRAPH: WorkflowGraph = { issues: [], ports: {}, untrusted: [] };
const CATALOG: WorkflowCatalog = { port_types: [], nodes: [] };

/** loans -> filter -> output, the first two in a group, with a note outside. */
function document(): WorkflowDocument {
  return {
    format: "databroom-workflow",
    version: 1,
    id: "wf_1",
    name: "Monthly",
    definition: {
      parameters: [],
      nodes: [
        { id: "s", kind: "source", config: { source: "loans" } },
        { id: "f", kind: "operation", config: { operation: "filter_rows", kwargs: { where: "x > 1" } } },
        { id: "o", kind: "output", config: { name: "result" } },
      ],
      edges: [
        { id: "sf", from: { node: "s", port: "dataset" }, to: { node: "f", port: "input" } },
        { id: "fo", from: { node: "f", port: "result" }, to: { node: "o", port: "input" } },
      ],
    },
    presentation: {
      positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, o: { x: 0, y: 600 } },
      groups: [{ id: "g", label: "Load", position: { x: -40, y: -40 }, size: { width: 320, height: 280 }, nodes: ["s", "f"] }],
      annotations: [{ id: "n", type: "note", text: "Monthly file", position: { x: 500, y: 0 }, size: { width: 200, height: 100 } }],
    },
  };
}

const groups = (doc: WorkflowDocument) => doc.presentation!.groups!;
const notes = (doc: WorkflowDocument) => doc.presentation!.annotations!;
const flowNode = (doc: WorkflowDocument, id: string) => toFlow(doc, NO_GRAPH, CATALOG).nodes.find((node) => node.id === id)!;

describe("drawing groups and notes", () => {
  it("draws the members of a group inside it, keeping the document's absolute places", () => {
    const flow = toFlow(document(), NO_GRAPH, CATALOG);
    expect(flow.nodes.map((node) => [node.id, node.type])).toEqual([["g", "group"], ["n", "note"], ["s", "step"], ["f", "step"], ["o", "step"]]);
    expect(flowNode(document(), "s")).toMatchObject({ parentId: "g", position: { x: 40, y: 40 } });
    expect(flowNode(document(), "o")).toMatchObject({ position: { x: 0, y: 600 } });
    expect(flowNode(document(), "o").parentId).toBeUndefined();
    expect(flowNode(document(), "g")).toMatchObject({ position: { x: -40, y: -40 }, width: 320, height: 280 });
    expect(flowNode(document(), "n")).toMatchObject({ position: { x: 500, y: 0 }, width: 200, height: 100 });
  });

  it("gives a group without place or size the room its members take", () => {
    const bare = document();
    delete groups(bare)[0].position;
    delete groups(bare)[0].size;
    const box = groupBox(bare, groups(bare)[0]);
    expect(box.x).toBeLessThan(0);
    expect(box.y).toBeLessThan(0);
    expect(box.y + box.height).toBeGreaterThan(140 + 56);
  });

  it("hides the members of a collapsed group and draws their outside connections on it", () => {
    const folded = applyGraphEdit(document(), { type: "update", id: "g", change: { collapsed: true } });
    const flow = toFlow(folded, NO_GRAPH, CATALOG);
    expect(flowNode(folded, "s").hidden).toBe(true);
    expect(flowNode(folded, "f").hidden).toBe(true);
    expect(flow.edges.map((edge) => [edge.id, edge.source, edge.sourceHandle, edge.target])).toEqual([["fo", "g", "group-out", "o"]]);
    expect(folded.definition).toEqual(document().definition);
  });

  it("leaves out an annotation of a kind it does not know, and shows the comment on its node", () => {
    const doc = document();
    notes(doc).push({ id: "x", type: "later" }, { id: "c", type: "comment", node: "f", text: "Check" });
    expect(toFlow(doc, NO_GRAPH, CATALOG).nodes.map((node) => node.id)).toEqual(["g", "n", "s", "f", "o"]);
    expect(commentOf(doc, "f")).toBe("Check");
    expect(flowNode(doc, "f").data).toMatchObject({ comment: "Check" });
  });
});

describe("editing groups and notes", () => {
  it("moves a group with its members, and nothing that runs", () => {
    const after = applyGraphEdit(document(), { type: "move", positions: { g: { x: 60, y: 0 }, s: { x: 999, y: 999 } } });
    expect(groups(after)[0].position).toEqual({ x: 60, y: 0 });
    expect(after.presentation!.positions).toEqual({ s: { x: 100, y: 40 }, f: { x: 100, y: 180 }, o: { x: 0, y: 600 } });
    expect(groups(after)[0].nodes).toEqual(["s", "f"]);
    expect(after.definition).toEqual(document().definition);
  });

  it("takes a node into the group it is dropped on and out of the one it leaves", () => {
    const inside = applyGraphEdit(document(), { type: "move", positions: { o: { x: 40, y: 150 } } });
    expect(groupOf(inside, "o")?.id).toBe("g");
    const outside = applyGraphEdit(inside, { type: "move", positions: { o: { x: 700, y: 700 } } });
    expect(groupOf(outside, "o")).toBeUndefined();
    expect(groups(outside)[0].nodes).toEqual(["s", "f"]);
  });

  it("does not take anything into a collapsed group", () => {
    const folded = applyGraphEdit(document(), { type: "update", id: "g", change: { collapsed: true } });
    const after = applyGraphEdit(folded, { type: "move", positions: { o: { x: 0, y: 0 } } });
    expect(groupOf(after, "o")).toBeUndefined();
  });

  it("goes round a node as tall as it is drawn, when the canvas says so", () => {
    const usual = applyGraphEdit(document(), { type: "addGroup", id: "h", label: "Out", members: ["f"] });
    const tall = applyGraphEdit(document(), { type: "addGroup", id: "h", label: "Out", members: ["f"], heights: { f: 120 } });
    expect(groups(tall)[1].size!.height - groups(usual)[1].size!.height).toBe(120 - SIZE.step.height);
  });

  it("groups what is chosen around it, taking it from any other group", () => {
    const after = applyGraphEdit(document(), { type: "addGroup", id: "h", label: "Out", members: ["f", "o", "n"] });
    const made = groups(after)[1];
    expect(made).toMatchObject({ id: "h", label: "Out", nodes: ["f", "o"], annotations: ["n"] });
    expect(groups(after)[0].nodes).toEqual(["s"]);
    const box = groupBox(after, made);
    const items = itemBoxes(after);
    for (const id of ["f", "o", "n"]) {
      expect(items[id].x).toBeGreaterThan(box.x);
      expect(items[id].y).toBeGreaterThan(box.y);
      expect(items[id].x + items[id].width).toBeLessThan(box.x + box.width);
      expect(items[id].y + items[id].height).toBeLessThan(box.y + box.height);
    }
  });

  it("joins a group from anywhere, growing it, and leaves it to its side", () => {
    const joined = applyGraphEdit(document(), { type: "join", member: "o", group: "g" });
    const box = groupBox(joined, groups(joined)[0]);
    expect(box.y + box.height).toBeGreaterThan(600);
    const left = applyGraphEdit(joined, { type: "join", member: "o", group: null });
    expect(groupOf(left, "o")).toBeUndefined();
    expect(positions(left).o.x).toBeGreaterThan(box.x + box.width);
  });

  it("adds notes, changes them and resizes them and groups", () => {
    let doc = applyGraphEdit(document(), { type: "addAnnotation", id: "m", annotationType: "markdown", position: { x: 800, y: 20 } });
    doc = applyGraphEdit(doc, { type: "update", id: "m", change: { text: "# Sources", color: "blue" } });
    expect(notes(doc)[1]).toMatchObject({ id: "m", type: "markdown", text: "# Sources", color: "blue", position: { x: 800, y: 20 } });
    doc = applyGraphEdit(doc, { type: "resize", id: "m", box: { x: 790.6, y: 20, width: 300.2, height: 90 } });
    expect(notes(doc)[1]).toMatchObject({ position: { x: 791, y: 20 }, size: { width: 300, height: 90 } });
    doc = applyGraphEdit(doc, { type: "resize", id: "g", box: { x: -40, y: -40, width: 500, height: 400 } });
    expect(groups(doc)[0].size).toEqual({ width: 500, height: 400 });
    expect(doc.definition).toEqual(document().definition);
  });

  it("keeps one comment a node, and none when its text is emptied", () => {
    let doc = applyGraphEdit(document(), { type: "comment", id: "c1", node: "f", text: "Check" });
    doc = applyGraphEdit(doc, { type: "comment", id: "c2", node: "f", text: "Checked" });
    expect(notes(doc).filter((note) => note.type === "comment")).toEqual([{ id: "c1", type: "comment", node: "f", text: "Checked" }]);
    doc = applyGraphEdit(doc, { type: "comment", id: "c3", node: "f", text: "  " });
    expect(notes(doc).map((note) => note.id)).toEqual(["n"]);
  });

  it("removes a group without its members, and a node with its comment and membership", () => {
    const ungrouped = applyGraphEdit(document(), { type: "remove", nodes: ["g"], edges: [] });
    expect(groups(ungrouped)).toEqual([]);
    expect(ungrouped.definition).toEqual(document().definition);
    const commented = applyGraphEdit(document(), { type: "comment", id: "c1", node: "f", text: "Check" });
    const gone = applyGraphEdit(commented, { type: "remove", nodes: ["f", "n"], edges: [] });
    expect(gone.definition.nodes.map((node) => node.id)).toEqual(["s", "o"]);
    expect(notes(gone)).toEqual([]);
    expect(groups(gone)[0].nodes).toEqual(["s"]);
  });

  it("is the same document when nothing changes", () => {
    const same = document();
    for (const edit of [
      { type: "move" as const, positions: { g: { x: -40, y: -40 }, n: { x: 500, y: 0 } } },
      { type: "update" as const, id: "n", change: { text: "Monthly file" } },
      { type: "update" as const, id: "gone", change: { text: "x" } },
      { type: "comment" as const, id: "c", node: "gone", text: "x" },
      { type: "comment" as const, id: "c", node: "f", text: "" },
      { type: "join" as const, member: "s", group: "g" },
      { type: "join" as const, member: "o", group: null },
      { type: "resize" as const, id: "n", box: { x: 500, y: 0, width: 200, height: 100 } },
      { type: "remove" as const, nodes: ["gone"], edges: [] },
    ]) {
      expect(applyGraphEdit(same, edit), edit.type).toBe(same);
    }
  });
});

describe("copy and paste", () => {
  it("copies nodes with the connections among them and their comments, under new ids and free names", () => {
    const commented = applyGraphEdit(document(), { type: "comment", id: "c1", node: "f", text: "Check" });
    const clip = copyItems(commented, ["f", "o"])!;
    const { document: pasted, ids } = pasteItems(commented, clip, { x: 700, y: 0 });
    expect(ids).toHaveLength(2);
    expect(ids).not.toContain("f");
    const [filter, output] = pasted.definition.nodes.slice(3);
    expect(filter.config).toEqual(commented.definition.nodes[1].config);
    expect(filter.config).not.toBe(commented.definition.nodes[1].config);
    expect(output.config.name).toBe("result_2");
    expect(pasted.definition.edges.slice(2)).toEqual([
      { id: expect.stringMatching(/^e_/), from: { node: filter.id, port: "result" }, to: { node: output.id, port: "input" } },
    ]);
    expect(positions(pasted)[filter.id]).toEqual({ x: 700, y: 140 });
    expect(commentOf(pasted, filter.id)).toBe("Check");
    expect(groupOf(pasted, filter.id)).toBeUndefined();
  });

  it("copies a group with everything in it, and a copy made inside a group stays in it", () => {
    const { document: pasted, ids } = pasteItems(document(), copyItems(document(), ["g", "n"])!, { x: 900, y: 0 });
    const made = groups(pasted)[1];
    expect(made.id).not.toBe("g");
    expect(made.nodes).toHaveLength(2);
    expect(made.position).toEqual({ x: 860, y: -40 });
    expect(ids).toEqual(expect.arrayContaining([made.id, ...made.nodes!]));
    expect(notes(pasted)[1]).toMatchObject({ type: "note", text: "Monthly file", position: { x: 1400, y: 0 } });
    const inside = pasteItems(document(), copyItems(document(), ["f"])!, { x: 20, y: 20 });
    expect(groupOf(inside.document, inside.ids[0])?.id).toBe("g");
  });

  it("copies nothing when only connections or nothing is chosen", () => {
    expect(copyItems(document(), [])).toBeNull();
    expect(copyItems(document(), ["gone"])).toBeNull();
  });
});
