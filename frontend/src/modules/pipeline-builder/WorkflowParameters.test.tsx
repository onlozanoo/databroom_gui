import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Binding, Parameter } from "../../api/parameters";
import type { RunRequest } from "../../api/workflowRuns";
import type { WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow, fakeSnapshot, WORKFLOW_CATALOG } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { copyItems, pasteItems } from "./clipboard";
import { idleNodes, lackingParameters, runnableNodes, useResults, waitingNodes } from "./execution";
import { applyGraphEdit, positions, toFlow, usesParameter, valueLinks } from "./graphAdapter";
import { useWorkflowStore } from "./store";
import { columnType } from "./ValueSettings";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  useWorkflowStore.setState({ open: {}, drafts: {} });
  useResults.setState({ height: 240, collapsed: false, sampleRows: 1000 });
});

afterEach(() => vi.unstubAllGlobals());

const LOW: Parameter = { id: "low", type: "float", default: 10 };

/** ventas -> filter (balance > low) -> output, and the highest balance of ventas as a value. */
function workflow(parameters: Parameter[] = [], bindings?: Record<string, Binding>): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.parameters = parameters;
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    {
      id: "f", kind: "operation", label: "Filter", config: { operation: "filter_rows", kwargs: { where: "balance > low" } },
      ...(bindings ? { bindings } : {}),
    },
    { id: "o", kind: "output", config: { name: "result" } },
    { id: "v", kind: "value", config: { measure: "max", column: "balance", type: "float" } },
  ];
  document.definition.edges = [
    { id: "s-f", from: { node: "s", port: "dataset" }, to: { node: "f", port: "input" } },
    { id: "f-o", from: { node: "f", port: "result" }, to: { node: "o", port: "input" } },
    { id: "s-v", from: { node: "s", port: "dataset" }, to: { node: "v", port: "input" } },
  ];
  document.presentation = {
    positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, o: { x: 0, y: 320 }, v: { x: 300, y: 140 } },
  };
  document.execution = { mode: "manual" };
  return document;
}

const nodeOf = (document: WorkflowDocument, id: string) => document.definition.nodes.find((item) => item.id === id)!;

describe("the values of the nodes in the document", () => {
  it("puts a value in one place only: from somewhere else, or written in the node", () => {
    const document = workflow([LOW]);
    nodeOf(document, "f").config = { operation: "filter_rows", kwargs: { where: "balance > low", keep: false } };
    const bound = applyGraphEdit(document, { type: "bind", node: "f", target: "keep", source: { parameter: "keep" } });
    expect(nodeOf(bound, "f")).toMatchObject({ bindings: { keep: { parameter: "keep" } } });
    expect(nodeOf(bound, "f").config.kwargs).toEqual({ where: "balance > low" });
    const free = applyGraphEdit(bound, { type: "unbind", node: "f", target: "keep", value: true });
    expect(nodeOf(free, "f")).not.toHaveProperty("bindings");
    expect(nodeOf(free, "f").config.kwargs).toEqual({ where: "balance > low", keep: true });
    // nothing changed: the same document, and no step to undo
    expect(applyGraphEdit(bound, { type: "bind", node: "f", target: "keep", source: { parameter: "keep" } })).toBe(bound);
    expect(applyGraphEdit(free, { type: "unbind", node: "f", target: "keep" })).toBe(free);
    expect(applyGraphEdit(document, { type: "parameters", parameters: [{ ...LOW }] })).toBe(document);
  });

  it("draws the value of another node as a connection, which is not one of the document", () => {
    const document = workflow([], { low: { node: "v" } });
    expect(valueLinks(document)).toEqual([
      { id: "value:f:low", from: { node: "v", port: "value" }, to: { node: "f", port: "low" } },
    ]);
    const drawn = toFlow(document, { issues: [], ports: {}, untrusted: [] }, WORKFLOW_CATALOG).edges.find((edge) => edge.id === "value:f:low");
    expect(drawn).toMatchObject({ source: "v", target: "f", targetHandle: "values-in", label: "low" });
    const without = applyGraphEdit(document, { type: "remove", nodes: [], edges: ["value:f:low"] });
    expect(nodeOf(without, "f")).not.toHaveProperty("bindings");
    expect(without.definition.edges).toEqual(document.definition.edges);
    // without the node the value is missing, and not a column with that name
    const alone = applyGraphEdit(document, { type: "remove", nodes: ["v"], edges: [] });
    expect(nodeOf(alone, "f").bindings).toEqual({ low: { node: "v" } });
  });

  it("makes the node wait for the one that gives the value", () => {
    const document = workflow([], { low: { node: "v" } });
    expect([...idleNodes(document)]).toEqual([]);
    nodeOf(document, "f").snapshot = fakeSnapshot(1);
    expect([...idleNodes(document)].sort()).toEqual(["s", "v"]); // a frozen one uses no value
    delete nodeOf(document, "f").snapshot;
    const graph = { issues: [{ code: "x", message: "", node_id: "v", edge_id: null }], ports: {}, untrusted: [] };
    expect([...runnableNodes(document, graph)]).toEqual(["s"]);
    const placed = positions({ ...document, presentation: { positions: {} } });
    expect(placed.f.y).toBeGreaterThan(placed.v.y);
    expect(placed.v.x).toBeGreaterThan(placed.f.x); // beside what the tables go through
  });

  it("knows who uses a parameter, and what waits for one without a value", () => {
    const used = (source: Binding, id: string) => usesParameter(nodeOf(workflow([], { low: source }), "f"), id);
    expect(used({ parameter: "low" }, "low")).toBe(true);
    expect(used({ expression: "low * 2" }, "low")).toBe(true);
    expect([used({ expression: "lowest + 'low'" }, "low"), used({ value: 1 }, "low")]).toEqual([false, false]);
    const document = workflow([{ id: "low", type: "float" }, { id: "other", type: "float" }], { low: { parameter: "low" } });
    const worth = (id: string) =>
      ({ id, type: "float" as const, value: null, level: null, code: "workflow_missing_parameter", message: "" });
    const graph = { issues: [], ports: {}, untrusted: [], parameters: [worth("low"), worth("other")] };
    expect(lackingParameters(document, graph)).toEqual(["low"]);
    const until = (id: string) => lackingParameters(document, graph, { scope: "until", targets: [id] });
    expect([until("v"), until("o"), lackingParameters(document, graph, { scope: "branch", targets: ["s"] })]).toEqual([[], ["low"], ["low"]]);
    expect([...waitingNodes(document, graph)]).toEqual(["f", "o"]);
  });

  it("copies the values with their nodes, and the parameters another workflow does not have", () => {
    const document = workflow([LOW, { id: "other", type: "date" }], { low: { parameter: "low" }, balance: { node: "v" } });
    const both = pasteItems(emptyWorkflow("wf_b", "Other"), copyItems(document, ["f", "v"])!, { x: 0, y: 0 });
    const [filter, value] = ["operation", "value"].map((kind) => both.document.definition.nodes.find((item) => item.kind === kind)!);
    expect(filter.bindings).toEqual({ low: { parameter: "low" }, balance: { node: value.id } });
    expect(both.document.definition.parameters).toEqual([LOW]);
    const beside = pasteItems(document, copyItems(document, ["f"])!, { x: 0, y: 0 });
    const made = beside.document.definition.nodes.at(-1)!;
    expect(made.bindings).toEqual({ low: { parameter: "low" }, balance: { node: "v" } });
    expect(beside.document.definition.parameters).toHaveLength(2);
  });

  it("reads the type of a column from its engine's name", () => {
    expect(["Int64", "uint8", "float64", "Decimal(10, 2)", "bool", "Datetime(us)", "date", "object"].map(columnType)).toEqual(
      ["integer", "integer", "float", "float", "bool", "date", "date", "string"]);
  });
});

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const panel = () => within(screen.getByRole("region", { name: "Selection" }));
const results = () => within(screen.getByRole("region", { name: "Results" }));

async function open(document = workflow(), { project: ofProject = [], computer = [] }: { project?: Parameter[]; computer?: Parameter[] } = {}) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = ofProject.length ? { parameters: ofProject } : {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.parameters = computer;
  api.workflows.documents[document.id] = document;
  api.workflows.columns = { ventas: ["balance", "city"] };
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("f")).not.toBeNull());
  const saved = () => api.workflows.documents.wf_a;
  const asked = () => api.calls.filter((call) => call.url.endsWith("/run")).map((call) => call.body as RunRequest);
  return { api, saved, asked, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;

const dialog = (name: string) => screen.findByRole("dialog", { name }).then((found) => within(found));
async function openParameters(user: User, name = /^Parameters: \d/) {
  await user.click(await screen.findByRole("button", { name }));
  return dialog("Parameters");
}

describe("the parameters of a workflow", () => {
  it("adds one with its rules, changes it and removes it", async () => {
    const { user, saved } = await open();
    const shown = await openParameters(user, /^Parameters: 0$/);
    const own = within(shown.getByRole("region", { name: "Of this workflow" }));
    await user.click(own.getByRole("button", { name: "New parameter" }));
    const form = within(own.getByRole("form", { name: "New parameter" }));
    await user.click(form.getByRole("button", { name: "Keep it" }));
    expect(form.getAllByRole("alert").map((alert) => alert.textContent)).toHaveLength(2); // its name and its value
    await user.type(form.getByRole("textbox", { name: /^Name/ }), "low");
    await user.selectOptions(form.getByRole("combobox", { name: "Type" }), "Whole number");
    await user.type(form.getByRole("spinbutton", { name: "Value" }), "5");
    await user.type(form.getByRole("textbox", { name: "Description" }), "Lowest balance");
    await user.click(form.getByText("Rules of its value"));
    await user.type(form.getByRole("spinbutton", { name: "Lowest" }), "0");
    await user.click(form.getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(saved().definition.parameters).toEqual([
      { id: "low", type: "integer", default: 5, description: "Lowest balance", min: 0 },
    ]));
    expect(await own.findByText("No step uses it.")).toBeInTheDocument();

    await user.click(own.getByRole("button", { name: "Change low" }));
    const change = within(own.getByRole("form", { name: "Change low" }));
    expect(change.getByRole("textbox", { name: "Name" })).toHaveAttribute("readonly");
    fireEvent.change(change.getByRole("spinbutton", { name: "Value" }), { target: { value: "-1" } });
    await user.click(change.getByRole("button", { name: "Keep it" }));
    expect(change.getByRole("alert")).toBeInTheDocument();
    fireEvent.change(change.getByRole("spinbutton", { name: "Value" }), { target: { value: "8" } });
    await user.click(change.getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(saved().definition.parameters?.[0].default).toBe(8));

    await user.click(own.getByRole("button", { name: "Remove low" }));
    await waitFor(() => expect(saved().definition.parameters).toEqual([]));
  });

  it("keeps what is being written when another one is removed", async () => {
    const { user, saved } = await open(workflow([LOW, { ...LOW, id: "tax" }]));
    const own = within((await openParameters(user)).getByRole("region", { name: "Of this workflow" }));
    await user.click(own.getByRole("button", { name: "Change low" }));
    await user.type(own.getByRole("textbox", { name: "Description" }), "Lowest");
    await user.click(own.getByRole("button", { name: "Remove tax" }));
    await waitFor(() => expect(saved().definition.parameters).toHaveLength(1));
    expect(own.getByRole("textbox", { name: "Description" })).toHaveValue("Lowest");
  });

  it("uses one of the project or of the computer, and says where its value comes from", async () => {
    const { user, saved, api } = await open(workflow(), {
      project: [{ id: "low", type: "float", default: 20 }], computer: [{ id: "low", type: "float", default: 1 }, { id: "tax", type: "float", default: 21 }],
    });
    const shown = await openParameters(user);
    const own = within(shown.getByRole("region", { name: "Of this workflow" }));
    await user.click(await own.findByRole("button", { name: "Use low (project)" }));
    await waitFor(() => expect(saved().definition.parameters).toEqual([{ id: "low", type: "float" }]));
    expect(await own.findByText("20 · project")).toBeInTheDocument();
    await user.click(own.getByRole("button", { name: "Use tax (this computer)" }));
    expect(await own.findByText("21 · this computer")).toBeInTheDocument();

    // without that of the project, the one of this computer
    await user.click(within(shown.getByRole("region", { name: "Of the project" })).getByRole("button", { name: "Remove low" }));
    expect(await own.findByText("1 · this computer")).toBeInTheDocument();
    const computer = within(shown.getByRole("region", { name: "Parameters of this computer" }));
    await user.click(computer.getByRole("button", { name: "Remove low" }));
    expect(await own.findByText(/^It has no value/)).toBeInTheDocument();
    expect(api.parameters).toEqual([{ id: "tax", type: "float", default: 21 }]);
  });
});

describe("where the values of a node come from", () => {
  it("gives the parameter of its name to a name of an expression", async () => {
    const { user, saved } = await open(workflow([LOW]));
    fireEvent.click(node("f"));
    await user.click(await panel().findByRole("button", { name: "Use the parameter low" }));
    await waitFor(() => expect(nodeOf(saved(), "f").bindings).toEqual({ low: { parameter: "low" } }));
    const row = within(await panel().findByRole("group", { name: "Value of low" }));
    expect(row.getByText("← low = 10")).toBeInTheDocument();
    await waitFor(() => expect(node("f")).toHaveTextContent("low ← low = 10"));
    expect(node("f")).toHaveAccessibleName(/with low ← low = 10/);
    await user.click(row.getByRole("button", { name: "Do not give a value to low" }));
    await waitFor(() => expect(nodeOf(saved(), "f")).not.toHaveProperty("bindings"));
  });

  it("takes the value of a field from a new parameter, and writes it again", async () => {
    const { user, saved } = await open();
    fireEvent.click(node("f"));
    await user.click(await panel().findByRole("button", { name: "Take the value of keep from somewhere else" }));
    const asked = await dialog("Value of keep");
    expect(asked.getByRole("combobox", { name: "It comes from" })).toHaveValue("new"); // there are none
    expect(asked.getByRole("combobox", { name: "Type" })).toHaveValue("bool");
    await user.selectOptions(asked.getByRole("combobox", { name: "Value" }), "no");
    await user.click(asked.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(nodeOf(saved(), "f").bindings).toEqual({ keep: { parameter: "keep" } }));
    expect(saved().definition.parameters).toEqual([{ id: "keep", type: "bool", default: false }]);
    // it is not a field any more
    expect(within(node("f")).queryByRole("checkbox")).toBeNull();
    await user.click(await panel().findByRole("button", { name: "Write the value of keep here" }));
    await waitFor(() => expect(nodeOf(saved(), "f").config.kwargs).toEqual({ where: "balance > low", keep: false }));
  });

  it("takes it from another step, an expression or a value, and refuses what brings a problem", async () => {
    const { user, saved } = await open(workflow([LOW]));
    fireEvent.click(node("f"));
    const give = async (button = "Change where low comes from") => {
      await user.click(await panel().findByRole("button", { name: button }));
      return within(await screen.findByRole("dialog"));
    };
    let asked = await give("Give a value to a name…");
    await user.selectOptions(asked.getByRole("combobox", { name: "Name" }), "low");
    await user.selectOptions(asked.getByRole("combobox", { name: "It comes from" }), "The value of another step");
    expect(asked.getByRole("combobox", { name: "Step" })).toHaveDisplayValue("Highest value of balance");
    await user.click(asked.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(nodeOf(saved(), "f").bindings).toEqual({ low: { node: "v" } }));
    expect(await panel().findByText("← value of “Highest value of balance”")).toBeInTheDocument();

    asked = await give();
    await user.selectOptions(asked.getByRole("combobox", { name: "It comes from" }), "An expression of parameters");
    await user.type(asked.getByRole("textbox", { name: "Expression" }), "lowest * 2");
    await user.click(asked.getByRole("button", { name: "Save" }));
    expect(await asked.findByRole("alert")).toHaveTextContent("lowest");
    expect(nodeOf(saved(), "f").bindings).toEqual({ low: { node: "v" } });
    fireEvent.change(asked.getByRole("textbox", { name: "Expression" }), { target: { value: "low * 2" } });
    await user.click(asked.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(nodeOf(saved(), "f").bindings).toEqual({ low: { expression: "low * 2" } }));

    asked = await give();
    await user.selectOptions(asked.getByRole("combobox", { name: "It comes from" }), "A value written here");
    await user.selectOptions(asked.getByRole("combobox", { name: "Type" }), "Date");
    fireEvent.change(asked.getByLabelText("Value"), { target: { value: "2026-12-31" } });
    await user.click(asked.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(nodeOf(saved(), "f").bindings).toEqual({ low: { value: "2026-12-31", type: "date" } }));
  });

  it("calls a new parameter as the name it is for, columns last", async () => {
    const { user, saved } = await open();
    fireEvent.click(node("f"));
    await waitFor(() => expect(within(node("f")).getByRole("textbox")).toBeInTheDocument());
    await user.click(await panel().findByRole("button", { name: "Give a value to a name…" }));
    const asked = await dialog("Give a value to a name");
    const name = asked.getByRole("combobox", { name: "Name" });
    await waitFor(() => expect(within(name).getAllByRole("option").map((item) => item.textContent)).toEqual(["low", "balance"]));
    const made = asked.getByRole("textbox", { name: /^Name/ });
    expect(made).toHaveValue("low");
    await user.selectOptions(name, "balance");
    expect(made).toHaveValue("balance");
    await user.selectOptions(name, "low");
    fireEvent.change(made, { target: { value: "lowest" } });
    await user.selectOptions(name, "balance");
    expect(made).toHaveValue("lowest"); // it was written
    await user.selectOptions(name, "low");
    await user.type(asked.getByRole("spinbutton", { name: "Value" }), "1.5");
    await user.click(asked.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(nodeOf(saved(), "f").bindings).toEqual({ low: { parameter: "lowest" } }));
  });

  it("takes one value out of a table, of the type of its column", async () => {
    const { user, saved } = await open();
    fireEvent.click(node("v"));
    await user.selectOptions(await panel().findByRole("combobox", { name: "What it takes" }), "Mean");
    await waitFor(() => expect(nodeOf(saved(), "v").config).toEqual({ measure: "mean", column: "balance", type: "float" }));
    await user.selectOptions(panel().getByRole("combobox", { name: "What it takes" }), "Highest value");
    await waitFor(() => expect(nodeOf(saved(), "v").config).toEqual({ measure: "max", column: "balance", type: "string" }));
    await user.selectOptions(panel().getByRole("combobox", { name: "What it takes" }), "How many rows");
    await waitFor(() => expect(nodeOf(saved(), "v").config).toEqual({ measure: "size", type: "integer" }));
    expect(panel().queryByRole("combobox", { name: "Column" })).toBeNull();
    expect(panel().queryByRole("combobox", { name: "If it fails" })).toBeNull();
  });
});

describe("running with parameters", () => {
  it("asks for the values that are missing, only for that run, and keeps them in it", async () => {
    const { user, asked, saved } = await open(
      workflow([{ id: "low", type: "float" }, { ...LOW, id: "tax", locked: true }], { low: { parameter: "low" } }));
    expect(await screen.findByRole("button", { name: "Parameters: 2. Some have no value" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Run" }));
    const values = await dialog("Run with other values");
    expect(asked()).toEqual([]);
    expect(values.getByText(/^These have no value: low/)).toBeInTheDocument();
    expect(values.getByRole("spinbutton", { name: "tax" })).toBeDisabled();
    await user.click(values.getByRole("button", { name: "Run" }));
    expect(values.getByRole("alert")).toBeInTheDocument();
    await user.type(values.getByRole("spinbutton", { name: "low" }), "7");
    await user.click(values.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(asked()[0]).toMatchObject({ scope: "all", mode: "full", parameters: { low: 7 } }));
    expect(saved().definition.parameters?.[0]).toEqual({ id: "low", type: "float" });
    fireEvent.click(node("f"));
    expect(await results().findByText("With other values")).toBeInTheDocument();
    await user.click(results().getByRole("tab", { name: "History" }));
    expect(await results().findByText(/low = 7 \(this run\)/)).toBeInTheDocument();
  });

  it("offers other values, and gives only the ones that changed", async () => {
    const { user, asked } = await open(workflow([LOW, { ...LOW, id: "tax" }], { low: { parameter: "low" } }));
    await user.click(screen.getByRole("button", { name: "Run a part, and when it runs" }));
    await user.click(await screen.findByRole("menuitem", { name: "Run with other values…" }));
    const values = await dialog("Run with other values");
    expect(values.getByRole("spinbutton", { name: "low" })).toHaveValue(10);
    fireEvent.change(values.getByRole("spinbutton", { name: "low" }), { target: { value: "3" } });
    await user.click(values.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(asked().map((run) => run.parameters)).toEqual([{ low: 3 }]));
  });

  it("starts nothing by itself for what waits for a value, and the rest does", async () => {
    const document = workflow([{ id: "low", type: "float" }], { low: { parameter: "low" } });
    document.execution = { mode: "reactive" };
    nodeOf(document, "v").kind = "output";
    nodeOf(document, "v").config = { name: "all" };
    const { asked } = await open(document);
    await waitFor(() => expect(asked().length).toBeGreaterThan(0), { timeout: 5000 });
    expect(asked().every((run) => run.scope !== "all" && !run.targets.some((id) => ["f", "o"].includes(id)))).toBe(true);
  });

  it("shows the value a step took on its node", async () => {
    const { user } = await open(workflow([], { low: { node: "v" } }));
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("v")).toHaveTextContent("42"));
    fireEvent.click(node("f"));
    await user.click(await results().findByRole("tab", { name: "Logs" }));
    expect(await results().findByText(/low = 42/)).toBeInTheDocument();
  });
});
