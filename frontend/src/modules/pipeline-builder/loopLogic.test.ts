import { describe, expect, it } from "vitest";

import type { Parameter } from "../../api/parameters";
import type { NodeRun, WorkflowRun } from "../../api/workflowRuns";
import type { WorkflowDocument, WorkflowGraph, WorkflowNode } from "../../api/workflows";
import { fits } from "../../parameters/values";
import { copyItems, misplaced, pasteItems } from "./clipboard";
import { hasRounds, isOfRound, isWarned } from "./execution";
import { applyGraphEdit } from "./graphAdapter";
import {
  firstLoop, givesOneTable, giversOf, graphInside, isVariable, knownRounds, loopPorts, loopTables, mainOutput, overTables, putInside,
  roundOf, variableFrom, viewOf, withName, withRoundNamed, withTableFrom, withTableName, withTables, withVariable,
} from "./loops";

const LOW: Parameter = { id: "low", type: "integer", default: 1 };
const wire = (from: string, port: string, to: string, into = "input", order?: number) =>
  ({ id: `${from}-${to}`, from: { node: from, port }, to: { node: to, port: into }, ...(order === undefined ? {} : { order }) });

const body = {
  nodes: [
    { id: "r", kind: "loop_input", config: {} },
    { id: "k", kind: "operation", config: { operation: "filter_rows", kwargs: { where: "city == here" } }, bindings: { here: { parameter: "city" } } },
    { id: "v", kind: "value", config: { measure: "max", column: "balance", type: "float" } },
    { id: "o", kind: "output", config: { name: "Clean" } },
    { id: "c", kind: "collection", config: { name: "tops", as: "dict", type: "float" }, bindings: { value: { node: "v" } } },
  ],
  edges: [wire("r", "dataset", "k"), wire("k", "result", "o"), wire("k", "result", "v")],
};
const LOOP: WorkflowNode = {
  id: "f", kind: "for_each", config: { over: { kind: "groups", column: "city", type: "string" }, variable: "city", body },
};

/** ventas -> f -> an output. */
function document(loop: WorkflowNode = LOOP): WorkflowDocument {
  return {
    id: "wf", name: "Monthly", version: 1,
    definition: {
      parameters: [LOW],
      nodes: [
        { id: "s", kind: "source", config: { source: "ventas" } }, loop, { id: "out", kind: "output", config: { name: "all" } },
      ],
      edges: [wire("s", "dataset", "f"), wire("f", "out:o", "out")],
    },
    presentation: { positions: { s: { x: 0, y: 0 } }, inside: { f: { positions: { r: { x: 5, y: 5 } } } } },
  } as unknown as WorkflowDocument;
}
const loopOf = (doc: WorkflowDocument) => doc.definition.nodes.find((node) => node.id === "f")!;
const over = (config: Record<string, unknown>, more: Record<string, unknown> = {}): WorkflowNode =>
  ({ ...LOOP, config: { ...LOOP.config, ...more, over: config } });

describe("the ports of a loop", () => {
  it("are what its inside gives and what it goes over", () => {
    expect(loopPorts(LOOP).inputs.map((port) => port.name)).toEqual(["input"]);
    expect(loopPorts(LOOP).outputs.map(({ name, type }) => [name, type])).toEqual([
      ["out:o", "dataset"], ["out:c", "dict<string,float>"], ["summary", "dataset"],
    ]);
    const tables = loopPorts(over({ kind: "tables" }, { tables: ["rates", "not a name", "rates"] })).inputs;
    expect(tables.map(({ name, variadic }) => [name, variadic])).toEqual([["inputs", true], ["table:rates", false]]);
    expect(mainOutput(LOOP)).toBe("out:o");
    expect(mainOutput({ ...LOOP, config: {} })).toBe("summary");
  });

  it("can be frozen only when it gives one table and nothing uses its summary", () => {
    const one = { ...LOOP, config: { ...LOOP.config, body: { ...body, nodes: body.nodes.slice(0, 4) } } };
    expect(givesOneTable(document(one), one)).toBe(true);
    expect(givesOneTable(document(), LOOP)).toBe(false);
    const used = document(one);
    used.definition.edges.push(wire("f", "summary", "out"));
    expect(givesOneTable(used, one)).toBe(false);
  });

  it("gives its collections to other nodes, but not while it is frozen", () => {
    expect(giversOf(document()).map(({ port, type }) => [port, type])).toEqual([["out:c", "dict<string,float>"]]);
    expect(giversOf(document({ ...LOOP, snapshot: {} } as unknown as WorkflowNode))).toEqual([]);
    expect(fits("list<integer>", ["list<float>"])).toBe(true);
    expect(fits("list<float>", ["list<integer>"])).toBe(false);
  });
});

describe("the inside of a loop", () => {
  it("is a workflow of its own, with the value of the round as a parameter", () => {
    const base = document();
    const view = viewOf(base, "f")!;
    expect(view.definition.nodes).toBe(body.nodes);
    expect(view.definition.parameters).toEqual([LOW, { id: "city", type: "string", round: true }]);
    expect(roundOf(view)).toBe("city");
    expect(view.presentation?.positions).toEqual({ r: { x: 5, y: 5 } });
    expect(viewOf(base, "f")).toBe(view); // the same one while nothing changes
    expect(viewOf(base, "s")).toBeNull();
  });

  it("goes back in its loop with what changed, and only that", () => {
    const base = document();
    const view = viewOf(base, "f")!;
    expect(putInside(base, "f", view)).toBe(base);
    const moved = putInside(base, "f", applyGraphEdit(view, { type: "move", positions: { r: { x: 50, y: 0 } } }));
    expect(moved.definition).toBe(base.definition);
    expect(moved.presentation?.inside?.f?.positions?.r).toEqual({ x: 50, y: 0 });
    expect(moved.presentation?.positions).toEqual(base.presentation?.positions);

    const fresh = { ...LOW, id: "high" };
    const added = putInside(base, "f", applyGraphEdit(view, { type: "parameters", parameters: [...view.definition.parameters!, fresh] }));
    expect(added.definition.parameters).toEqual([LOW, fresh]); // without the value of the round
  });

  it("takes away the connections of an output that is not there any more", () => {
    const base = document();
    const without = putInside(base, "f", applyGraphEdit(viewOf(base, "f")!, { type: "remove", nodes: ["o"], edges: [] }));
    expect(without.definition.edges.map((edge) => edge.id)).toEqual(["s-f"]);
    expect(loopOf(without).config.over).toEqual(LOOP.config.over);
  });

  it("has what is known of it, with the value of its round", () => {
    const graph = {
      issues: [{ code: "x", message: "", node_id: "f", edge_id: null }], ports: {}, untrusted: [],
      parameters: [{ id: "low", type: "integer", value: 1, level: null, code: null, message: null }],
      inside: { f: { issues: [{ code: "y", message: "", node_id: "k", edge_id: null }], ports: {}, untrusted: ["k"], bindings: {} } },
    } as unknown as WorkflowGraph;
    const found = graphInside(graph, document(), "f", "Cali");
    expect(found.issues.map((issue) => issue.code)).toEqual(["y"]);
    expect(found.untrusted).toEqual(["k"]);
    expect(found.parameters!.map(({ id, value }) => [id, value])).toEqual([["low", 1], ["city", "Cali"]]);
  });
});

describe("the settings of a loop", () => {
  it("start from what each round gets, as it came", () => {
    const made = { id: "n", kind: "for_each", config: firstLoop("result", ["i", "o", "e"], "group") } as WorkflowNode;
    expect(loopPorts(made).outputs.map((port) => port.name)).toEqual(["out:o", "summary"]);
    expect(viewOf({ ...document(), definition: { nodes: [made], edges: [] } }, "n")!.definition.edges).toEqual([
      { id: "e", from: { node: "i", port: "dataset" }, to: { node: "o", port: "input" } },
    ]);
  });

  it("call the value of the round as its column, when that can be a name", () => {
    expect(variableFrom("ciudad", [])).toBe("ciudad");
    expect(variableFrom("Categoría del año", [])).toBe("Categoria_del_ano");
    expect(variableFrom("2024", [])).toBe("group_2024");
    expect(variableFrom("城市", [])).toBe("group");
    expect(variableFrom("in", [])).toBe("in_");
    expect(variableFrom("low", ["low", "low_2"])).toBe("low_3");
    expect([isVariable("mes_1"), isVariable("año"), isVariable("1a"), isVariable("")]).toEqual([true, false, false, false]);
  });

  it("rename that value wherever it is used inside", () => {
    expect(withName("city == 'city' and `city` > 0 and city_2 != city", "city", "town")).toBe("town == 'city' and `city` > 0 and city_2 != town");
    const node = { ...LOOP, config: { ...LOOP.config, body: { ...body, nodes: [
      ...body.nodes, { id: "e", kind: "show", config: { text: "{a}" }, bindings: { a: { expression: "city + low" }, b: { parameter: "low" } } },
    ] } } };
    const renamed = withVariable(node, "town") as { variable: string; body: typeof body };
    expect(renamed.variable).toBe("town");
    expect(renamed.body.nodes[1].bindings).toEqual({ here: { parameter: "town" } });
    expect(renamed.body.nodes.at(-1)!.bindings).toEqual({ a: { expression: "town + low" }, b: { parameter: "low" } });
    expect(withVariable(node, "city")).toEqual(node.config);
  });

  it("name the tables that are the same in every round, also inside and in their connections", () => {
    const inner = { ...body, nodes: [...body.nodes, { id: "t", kind: "loop_input", config: { input: "table:rates" } }] };
    const node = over({ kind: "groups", column: "city", type: "string" }, { tables: ["rates", "costs"], body: inner });
    const doc = document(node);
    doc.definition.edges.push(wire("s", "dataset", "f", "table:rates"));
    const renamed = applyGraphEdit(doc, { type: "config", node: "f", config: withTableName(node, "rates", "taxes") });
    expect(loopOf(renamed).config.tables).toEqual(["taxes", "costs"]);
    expect(viewOf(renamed, "f")!.definition.nodes.at(-1)!.config).toEqual({ input: "table:taxes" });
    expect(renamed.definition.edges.at(-1)!.to.port).toBe("table:taxes");
    const gone = applyGraphEdit(renamed, { type: "config", node: "f", config: withTables(loopOf(renamed), []) });
    expect("tables" in loopOf(gone).config).toBe(false);
    expect(gone.definition.edges.map((edge) => edge.to.port)).toEqual(["input", "input"]);
  });

  it("keep the connections when it goes over something else", () => {
    const step = { id: "p", kind: "operation", label: "Sorted", config: { operation: "sort_rows", kwargs: {} } };
    const doc = document();
    doc.definition.nodes.push(step);
    doc.definition.edges[0] = wire("p", "result", "f");
    const tables = applyGraphEdit(doc, {
      type: "config", node: "f", config: { ...LOOP.config, over: overTables(doc, LOOP, (giver) => String(giver.label)) },
    });
    expect(tables.definition.edges[0]).toMatchObject({ to: { node: "f", port: "inputs" }, order: 0 });
    expect(loopTables(tables, loopOf(tables)).map((table) => table.name)).toEqual(["Sorted"]);

    // a source has a name of its own; a step is called as it is on screen, and not twice the same
    tables.definition.edges.push(wire("s", "dataset", "f", "inputs", 1), { ...wire("q", "result", "f", "inputs", 2) });
    expect(withTableFrom(tables, "f", { node: "s", port: "dataset" }, "Anything")).toBeNull();
    const named = { ...loopOf(tables), config: withTableFrom(tables, "f", { node: "q", port: "result" }, "Sorted")! };
    expect(loopTables(tables, named).map((table) => table.name)).toEqual(["Sorted", "ventas", "Sorted 2"]);
    expect(loopTables(tables, { ...named, config: withRoundNamed(named, "p:result", " ") })[0].name).toBe("p");

    const back = applyGraphEdit(tables, { type: "config", node: "f", config: LOOP.config });
    expect(back.definition.edges.filter((edge) => edge.to.node === "f")).toEqual([wire("p", "result", "f")]);
  });
});

describe("copying in and out of a loop", () => {
  it("says what cannot be where it is pasted", () => {
    const inner = copyItems(viewOf(document(), "f")!, ["r", "k", "c"])!;
    expect(misplaced(inner, false).map((node) => node.id)).toEqual(["r", "c"]);
    expect(misplaced(inner, true)).toEqual([]);
    expect(misplaced(copyItems(document(), ["s", "f", "out"])!, true).map((node) => node.id)).toEqual(["s", "f"]);
  });

  it("uses the value of the round of the loop it is pasted in", () => {
    const clip = copyItems(viewOf(document(), "f")!, ["k", "o"])!;
    expect(clip.parameters).toEqual([]); // the value of the round is not a parameter to carry
    const other = viewOf(document({ ...LOOP, config: withVariable(LOOP, "town") }), "f")!;
    const { document: pasted, ids } = pasteItems(other, clip, { x: 10, y: 10 });
    const made = pasted.definition.nodes.filter((node) => ids.includes(node.id));
    expect(made[0].bindings).toEqual({ here: { parameter: "town" } });
    expect(made[1].config.name).not.toBe("Clean"); // two outputs would have the same name
  });

  it("copies a whole loop with its drawing", () => {
    const { document: pasted, ids } = pasteItems(document(), copyItems(document(), ["f"])!, { x: 10, y: 10 });
    const [copy] = ids;
    expect(viewOf(pasted, copy)!.definition.nodes.map((node) => node.id)).toEqual(["r", "k", "v", "o", "c"]);
    expect(pasted.presentation?.inside?.[copy]).toEqual({ positions: { r: { x: 5, y: 5 } } });
  });
});

describe("the rounds of a run", () => {
  const rounds = (values: string[], ran: number[]) => ({
    total: values.length, values, left_out: [],
    ran: ran.map((number) => ({ number, value: values[number - 1], status: "success", message: null, node: null, rows: {}, shown: [], left_out: [] })),
  });
  const run = (found: Partial<NodeRun>, more: Partial<WorkflowRun> = {}) =>
    ({ mode: "preview", nodes: [{ node_id: "f", status: "success", ...found }], ...more }) as unknown as WorkflowRun;

  it("are those written in it, or those of its last run", () => {
    expect(knownRounds(over({ kind: "values", type: "integer", values: [5, 10] }), [])).toEqual({ values: [5, 10], total: 2 });
    expect(knownRounds(LOOP, [undefined])).toBeNull();
    expect(knownRounds(LOOP, [undefined, run({ rounds: rounds(["Cali", "Pasto"], [1]) } as Partial<NodeRun>)])).toEqual({
      values: ["Cali", "Pasto"], total: 2,
    });
  });

  it("tell whether a run is of the one that is asked for", () => {
    const looked = run({}, { loop: { node: "f", number: 2, value: "Pasto" } } as Partial<WorkflowRun>);
    expect(isOfRound(looked, "f", { f: "Pasto" })).toBe(true);
    expect(isOfRound(looked, "f", {})).toBe(false); // the first one
    expect(isOfRound(looked, "g", { g: "Pasto" })).toBe(false);
    const preview = run({ rounds: rounds(["Cali", "Pasto"], [2]) } as Partial<NodeRun>);
    expect(hasRounds(preview, { f: "Pasto" })).toBe(true);
    expect(hasRounds(preview, {})).toBe(false);
    expect(hasRounds(run({ rounds: rounds(["Cali", "Pasto"], [1]) } as Partial<NodeRun>), { f: "Neiva" })).toBe(true); // it is gone
  });

  it("warn when some failed", () => {
    expect(isWarned({ rounds: { total: 2, done: 1, failed: 1 } as never })).toBe(true);
    expect(isWarned({ rounds: rounds(["Cali"], [1]) })).toBe(false);
  });
});
