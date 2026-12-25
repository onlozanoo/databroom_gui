import { describe, expect, it } from "vitest";

import type { Binding, Parameter } from "../../api/parameters";
import type { WorkflowNode } from "../../api/workflows";
import { emptyWorkflow, WORKFLOW_CATALOG } from "../../test/fakeWorkflows";
import {
  columnDifferences, firstSettings, literal, mentions, neededNames, proposedColumns, readComparison, readValues, toConditions,
  toValues, valuesFor, written, type Case,
} from "./decisions";
import { applyGraphEdit, itemBoxes, portsOf, stepWidth } from "./graphAdapter";

const switchNode = (mode: string, cases: Case[], bindings: Record<string, Binding> = {}): WorkflowNode =>
  ({ id: "d", kind: "switch", config: { mode, cases }, bindings });
function documentWith(node: WorkflowNode, parameters: Parameter[] = []) {
  const document = emptyWorkflow("wf", "W");
  document.definition.nodes = [node];
  document.definition.parameters = parameters;
  return document;
}
const SEGMENT: Parameter = { id: "segment", type: "string" };

describe("the names of a node that decides", () => {
  it("knows a name from a text or a part of another name", () => {
    expect(mentions("n_rows > 0 and x == 'low'", "n_rows")).toBe(true);
    expect(mentions("x == 'low' or lowest > 1", "low")).toBe(false);
    expect(mentions("año > 3", "año")).toBe(true);
    expect(mentions(undefined, "a")).toBe(false);
  });

  it("needs a value for those of the conditions, and not for the columns of the rules about rows", () => {
    const node: WorkflowNode = {
      id: "a", kind: "assert", config: { checks: [{ type: "table", expr: "n_rows > low" }, { type: "rule", expr: "balance > floor" }] },
    };
    const takes = { params: [], names: ["balance", "floor", "low", "n_rows"] };
    expect(neededNames(node, takes)).toEqual(["low", "n_rows"]);
    expect(neededNames(switchNode("value", []), { params: [], names: [] })).toEqual(["value"]);
  });

  it("gives what goes without saying, keeps the rest and says what is lacking", () => {
    const node: WorkflowNode = {
      id: "i", kind: "if", config: { condition: "" }, bindings: { old: { value: 1 }, top: { value: 2 } },
    };
    const found = valuesFor(node, { params: [], names: ["n_rows", "segment", "top", "what"] }, [SEGMENT]);
    expect(found).toEqual({
      bindings: { top: { value: 2 }, n_rows: { measure: "size", type: "integer" }, segment: { parameter: "segment" } }, lacking: ["what"],
    });
  });

  it("leaves what is still to be written out of what is checked", () => {
    const cases = [{ id: "a", values: ["x"] }, { id: "b", values: [] }];
    expect(written(switchNode("value", cases))?.config.cases).toEqual([cases[0]]);
    expect(written(switchNode("value", [cases[1]]))).toBeNull();
    expect(written({ id: "i", kind: "if", config: { condition: " " } })).toBeNull();
  });
});

describe("the two modes of a switch", () => {
  it("writes the values as conditions that choose the same", () => {
    const node = switchNode("value", [
      { id: "a", label: "Firms", values: ["SME", "O'Hara"] }, { id: "b", values: ["Retail"] }, { id: "c", values: [] },
    ], { value: { parameter: "segment" } });
    expect(toConditions(documentWith(node, [SEGMENT]), node)).toEqual({
      config: {
        mode: "conditions",
        cases: [
          { id: "a", label: "Firms", condition: "segment in ['SME', 'O\\'Hara']" }, { id: "b", condition: "segment == 'Retail'" },
          { id: "c", condition: "" },
        ],
      },
      bindings: { segment: { parameter: "segment" } },
    });
  });

  it("goes and comes back without losing anything", () => {
    const by = (type: Parameter["type"], values: Case["values"]) => {
      const node = switchNode("value", [{ id: "a", values }], { value: { parameter: "x" } });
      const document = documentWith(node, [{ id: "x", type }]);
      const there = { ...node, ...toConditions(document, node) };
      const { lost, ...back } = toValues(document, there);
      expect(lost).toEqual([]);
      expect(back).toEqual({ config: node.config, bindings: node.bindings });
    };
    by("string", ["a, b", "it's \"x\"", "back\\slash", "10"]);
    by("integer", [1, -20]);
    by("bool", [true, false]);
    by("date", ["2026-12-24", "2026-12-25"]);
  });

  it("says which conditions would be lost", () => {
    const cases = [
      { id: "a", condition: "n > 3" }, { id: "b", condition: "seg == 'x'" }, { id: "c", condition: "seg in ['x', 'y']" },
      { id: "d", condition: "" }, { id: "e", condition: "other == 1" },
    ];
    const node = switchNode("conditions", cases, { seg: { parameter: "segment" }, n: { value: 1 } });
    const { lost, config, bindings } = toValues(documentWith(node, [SEGMENT]), node);
    // the first condition wins, so that "x" is of the case "b"
    expect(lost.map((item) => item.id)).toEqual(["a", "c", "e"]);
    expect(config.cases).toEqual([
      { id: "a", values: [] }, { id: "b", values: ["x"] }, { id: "c", values: ["y"] }, { id: "d", values: [] }, { id: "e", values: [] },
    ]);
    expect(bindings).toEqual({ value: { parameter: "segment" } });
  });

  it("does not take a decimal for something to compare with", () => {
    const node = switchNode("conditions", [{ id: "a", condition: "rate == 1" }], { rate: { parameter: "rate" } });
    expect(toValues(documentWith(node, [{ id: "rate", type: "float" }]), node)).toMatchObject({ bindings: {}, lost: [{ id: "a" }] });
    expect(readComparison("a == 1.5")).toBeNull();
    expect(readComparison("a == 1 or b == 2")).toBeNull();
    expect(readComparison("day in [date('2026-01-01'),]")).toEqual({ name: "day", values: ["2026-01-01"] });
    expect(literal(null)).toBe("None");
  });

  it("reads the values typed for each type", () => {
    expect(readValues("1\n 2\n\n1", "integer")).toEqual({ values: [1, 2], wrong: null });
    expect(readValues("1\nx", "integer").wrong).toBe("x");
    expect(readValues("1\ntrue", "string").values).toEqual(["1", "true"]);
    expect(readValues("2026-13", "date").wrong).toBe("2026-13");
    expect(readValues("1\ntrue\nx", null).values).toEqual([1, true, "x"]);
  });
});

describe("the outputs of the nodes that decide in the document", () => {
  const graph = { issues: [], ports: {}, untrusted: [] };
  it("has one for each case, and takes its connections away with it", () => {
    const node = switchNode("value", [{ id: "a", values: ["x"] }, { id: "b", values: ["y"] }]);
    const document = documentWith(node);
    document.definition.nodes.push({ id: "o", kind: "output", config: { name: "o" } }, { id: "p", kind: "output", config: { name: "p" } });
    document.definition.edges = ["a", "b"].map((id) => (
      { id, from: { node: "d", port: `case:${id}` }, to: { node: id === "a" ? "o" : "p", port: "input" } }));
    expect(portsOf(document, node, graph, WORKFLOW_CATALOG).outputs.map((port) => port.name)).toEqual(["case:a", "case:b", "other"]);
    const change = (config: Record<string, unknown>) => applyGraphEdit(document, { type: "config", node: "d", config, bindings: {} });
    expect(change({ mode: "conditions", cases: [{ id: "b", condition: "" }, { id: "a", condition: "" }] }).definition.edges).toHaveLength(2);
    expect(change({ mode: "value", cases: [{ id: "b", values: ["y"] }] }).definition.edges.map((edge) => edge.id)).toEqual(["b"]);
  });

  it("is as wide as its outputs need", () => {
    const wide = switchNode("value", ["a", "b", "c", "d"].map((id) => ({ id, values: [id] })));
    expect(stepWidth(wide)).toBe(420);
    expect(itemBoxes(documentWith(wide)).d.width).toBe(420);
    expect(stepWidth(switchNode("value", [{ id: "a" }]))).toBe(200);
  });

  it("keeps the table a rule compares with when it gets another name", () => {
    const rule = (other: string) => ({ checks: [{ type: "referential", columns: ["a"], other }] });
    const node: WorkflowNode = { id: "d", kind: "assert", config: rule("clients") };
    const document = documentWith(node);
    document.definition.edges = [{ id: "e", from: { node: "s", port: "dataset" }, to: { node: "d", port: "ref:clients" } }];
    expect(portsOf(document, node, graph, WORKFLOW_CATALOG).inputs.map((port) => port.name)).toEqual(["input", "ref:clients"]);
    const named = applyGraphEdit(document, { type: "config", node: "d", config: rule("people") });
    expect(named.definition.edges[0].to.port).toBe("ref:people");
    expect(applyGraphEdit(document, { type: "config", node: "d", config: { checks: [] } }).definition.edges).toEqual([]);
  });

  it("starts from something that works", () => {
    expect(firstSettings("if", "", "")).toMatchObject({ config: { condition: "n_rows > 0" }, bindings: { n_rows: { measure: "size" } } });
    expect(firstSettings("assert", "", "It has rows")?.config.checks).toEqual(
      [{ type: "table", name: "It has rows", expr: "n_rows > 0", severity: "critical" }]);
    expect(firstSettings("switch", "conditions", "")?.config.mode).toBe("conditions");
    expect(firstSettings("operation", "sort_rows", "")).toBeNull();
  });
});

describe("the columns of the branches", () => {
  const branch = (node: string, columns: Record<string, string> | null) => ({
    port: "inputs", node, engine: null, columns: columns && Object.entries(columns).map(([name, dtype]) => ({ name, dtype })),
  });
  it("proposes those of every branch, with a type that suits all", () => {
    expect(proposedColumns([branch("a", { id: "int64", fee: "Float64" }), branch("b", { id: "float64", when: "Datetime(us)" }), branch("c", null)]))
      .toEqual([{ name: "id", type: "numeric" }, { name: "fee", type: "float" }, { name: "when", type: "datetime" }]);
  });

  it("says which ones are not in all, once two are known", () => {
    const a = branch("a", { id: "int64", fee: "float64" });
    expect(columnDifferences([a, branch("b", null)])).toEqual([]);
    expect(columnDifferences([a, branch("b", { id: "object" })])).toEqual([
      { name: "id", missing: [], types: ["integer", "text"] }, { name: "fee", missing: ["b"], types: [] },
    ]);
  });
});
