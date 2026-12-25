import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Parameter } from "../../api/parameters";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow, type FakeWorkflows } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { useResults } from "./execution";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  useWorkflowStore.setState({ open: {}, drafts: {} });
  useResults.setState({ height: 240, collapsed: false, sampleRows: 1000 });
});

afterEach(() => vi.unstubAllGlobals());

const SEGMENT: Parameter = { id: "segment", type: "string", default: "SME", choices: ["SME", "Retail", "Corporate"] };
const SIZE = { measure: "size", type: "integer" } as const;

/** ventas -> ``decision`` -> an output for each of its first two ports, which can go through ``join``. */
function workflow(decision: Omit<WorkflowNode, "id">, ports: [string, string], join?: Omit<WorkflowNode, "id">): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.parameters = [SEGMENT];
  const step = (id: string, label: string): WorkflowNode => ({
    id, kind: "operation", label, config: { operation: "sort_rows", kwargs: {} },
  });
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } }, 
    { id: "d", ...decision } as WorkflowNode, step("a", "First"), step("b", "Second"),
    ...(join ? [{ id: "j", ...join } as WorkflowNode, { id: "o", kind: "output", config: { name: "joined" } }]
      : [{ id: "oa", kind: "output", config: { name: "one" } }, { id: "ob", kind: "output", config: { name: "two" } }]),
  ];
  const wire = (from: string, port: string, to: string, into = "input", order?: number) =>
    ({ id: `${from}-${to}`, from: { node: from, port }, to: { node: to, port: into }, ...(order === undefined ? {} : { order }) });
  document.definition.edges = [
    wire("s", "dataset", "d"), wire("d", ports[0], "a"), wire("d", ports[1], "b"),
    ...(join ? [wire("a", "result", "j", "inputs", 0), wire("b", "result", "j", "inputs", 1), wire("j", "result", "o")]
      : [wire("a", "result", "oa"), wire("b", "result", "ob")]),
  ];
  document.presentation = {
    positions: Object.fromEntries(document.definition.nodes.map(({ id }, index) => [id, { x: (index % 2) * 300, y: index * 120 }])),
  };
  document.execution = { mode: "manual" };
  return document;
}

const IF = { kind: "if", label: "Enough", config: { condition: "n_rows > 0" }, bindings: { n_rows: SIZE } };
const BY_VALUE = {
  kind: "switch", label: "Segment",
  config: { mode: "value", cases: [{ id: "c1", label: "Firms", values: ["SME", "Corporate"] }, { id: "c2", values: ["Retail"] }] },
  bindings: { value: { parameter: "segment" } },
};
const BY_CONDITIONS = {
  kind: "switch", label: "By size",
  config: { mode: "conditions", cases: [{ id: "c1", label: "Large", condition: "n_rows > 1000" }, { id: "c2", condition: "n_rows > 10" }] },
  bindings: { n_rows: SIZE },
};

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const panel = () => within(screen.getByRole("region", { name: "Selection" }));
const results = () => within(screen.getByRole("region", { name: "Results" }));

async function open(document: WorkflowDocument, change: (state: FakeWorkflows) => void = () => {}) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.columns = { ventas: ["balance", "city"] };
  change(api.workflows);
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("d")).not.toBeNull());
  const saved = (id = "d") => api.workflows.documents.wf_a.definition.nodes.find((item) => item.id === id)!;
  return { api, saved, user: userEvent.setup() };
}

const choose = (id: string) => fireEvent.click(node(id));
/** Type a text in a field that is kept when it is left. */
const write = (field: HTMLElement, text: string) => {
  fireEvent.change(field, { target: { value: text } });
  fireEvent.blur(field);
};
const outputs = (id: string) => [...node(id).querySelectorAll(".react-flow__handle.source")].map((handle) => handle.getAttribute("aria-label"));

describe("an if", () => {
  it("is added asking for something that works, and says both outputs", async () => {
    const { user, api } = await open(workflow(IF, ["true", "false"]));
    await user.click(screen.getByRole("button", { name: "Decisions" }));
    await user.click(await screen.findByRole("button", { name: "If: yes or no" }));
    await waitFor(() => expect(api.workflows.documents.wf_a.definition.nodes.at(-1)).toMatchObject({
      kind: "if", config: { condition: "n_rows > 0" }, bindings: { n_rows: SIZE },
    }));
    expect(outputs("d")).toEqual(["Output Yes of Enough", "Output No of Enough"]);
    expect(node("d")).toHaveTextContent("n_rows > 0");
  });

  it("keeps its condition with the values that go without saying, and asks for the rest", async () => {
    const { user, saved } = await open(workflow(IF, ["true", "false"]));
    choose("d");
    const condition = await panel().findByRole("textbox", { name: "Condition" });
    write(condition, "n_rows > low and segment == 'SME'");
    await waitFor(() => expect(saved().config.condition).toBe("n_rows > low and segment == 'SME'"));
    expect(saved().bindings).toEqual({ n_rows: SIZE, segment: { parameter: "segment" } });
    expect(await panel().findByText("“low” has no value.")).toBeInTheDocument();

    await user.click(panel().getByRole("button", { name: "Choose the value of low" }));
    const asked = within(await screen.findByRole("dialog", { name: "Value of low" }));
    expect(asked.getByRole("combobox", { name: "It comes from" })).toHaveDisplayValue("A measure of the table that comes in");
    await user.click(asked.getByRole("button", { name: "Save" }));
    expect(asked.getByRole("alert")).toHaveTextContent("Choose what is taken of the table");
    await user.selectOptions(asked.getByRole("combobox", { name: "What it takes" }), "Highest value");
    await user.selectOptions(await asked.findByRole("combobox", { name: "Column" }), "balance");
    await user.click(asked.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved().bindings?.low).toMatchObject({ measure: "max", column: "balance" }));
    expect(node("d")).toHaveTextContent("low ← Highest value of balance");
  });

  it("does not keep a wrong condition, and what was typed stays with the reason", async () => {
    const { saved } = await open(workflow(IF, ["true", "false"]));
    choose("d");
    const condition = await panel().findByRole("textbox", { name: "Condition" });
    write(condition, "n_rows >");
    expect(await panel().findByRole("alert")).toHaveTextContent("Syntax error");
    expect(condition).toHaveValue("n_rows >");
    expect(condition).toHaveAccessibleDescription(/Syntax error/);
    expect(saved().config.condition).toBe("n_rows > 0");
  });

  it("has nothing of what it cannot do", async () => {
    await open(workflow(IF, ["true", "false"]));
    choose("d");
    await panel().findByRole("textbox", { name: "Condition" });
    expect(panel().queryByRole("button", { name: "Freeze the result" })).toBeNull();
    expect(panel().queryByRole("combobox", { name: "Engine" })).toBeNull();
    expect(panel().queryByRole("group", { name: "If it fails" })).toBeNull();
    const goes = within(panel().getByRole("group", { name: "Outputs" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(goes).toEqual(["Yes Goes on to: First", "No Goes on to: Second"]);
  });

  it("is chosen by the name of its output where another node takes it", async () => {
    await open(workflow(IF, ["true", "false"]));
    choose("a");
    const input = await panel().findByRole("combobox", { name: "Input" });
    expect(input).toHaveDisplayValue("Enough · Yes");
    expect(within(input).getByRole("option", { name: "Enough · No" })).toBeInTheDocument();
  });
});

describe("a switch", () => {
  it("looks different in each mode, on the canvas and in words", async () => {
    await open(workflow(BY_VALUE, ["case:c1", "case:c2"]));
    expect(node("d")).toHaveTextContent("By value");
    expect(node("d")).toHaveTextContent("Value to compare ← segment = SME");
    expect(outputs("d")).toEqual(["Output Firms of Segment", "Output Retail of Segment", "Output Other of Segment"]);
    expect(within(node("d")).queryByRole("list")).toBeNull();
    expect(node("d")).toHaveAccessibleName(/^Segment, By value/);
  });

  it("lists its conditions in order when it chooses by them", async () => {
    await open(workflow(BY_CONDITIONS, ["case:c1", "case:c2"]));
    expect(node("d")).toHaveTextContent("By conditions");
    expect(within(node("d")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["n_rows > 1000", "n_rows > 10"]);
    expect(outputs("d")).toEqual(["Output Large of By size", "Output n_rows > 10 of By size", "Output Other of By size"]);
  });

  it("edits the values of a case, one in each line, and refuses one that is in another", async () => {
    const { user, saved } = await open(workflow(BY_VALUE, ["case:c1", "case:c2"]));
    choose("d");
    const values = await panel().findByRole("textbox", { name: "Values of case 2" });
    write(values, "Retail\nSME");
    expect(await panel().findByRole("alert")).toHaveTextContent("two cases");
    write(values, "Retail\nMicro");
    await waitFor(() => expect(saved().config.cases).toMatchObject([{ id: "c1" }, { id: "c2", values: ["Retail", "Micro"] }]));
    await user.click(panel().getByRole("button", { name: "Add a case" }));
    await waitFor(() => expect(saved().config.cases).toHaveLength(3));
    write(await panel().findByRole("textbox", { name: "Name of case 3 (optional)" }), "Rest");
    await waitFor(() => expect(saved().config.cases).toMatchObject([{}, {}, { label: "Rest", values: [] }]));
    await user.click(panel().getByRole("button", { name: "Remove the case Rest" }));
    await waitFor(() => expect(saved().config.cases).toHaveLength(2));
  });

  it("offers the choices of the parameter that have no case", async () => {
    const document = workflow({ ...BY_VALUE, config: { mode: "value", cases: [{ id: "c1", values: ["SME"] }, { id: "c2", values: [] }] } },
      ["case:c1", "case:c2"]);
    const { user, saved } = await open(document, (state) => {
      state.notices = [{
        code: "workflow_choices_without_case", message: "", node_id: "d", edge_id: null, details: { values: ["Retail", "Corporate"] },
      }];
    });
    choose("d");
    expect(await panel().findByText(/2 values without a case: Retail, Corporate/)).toBeInTheDocument();
    await user.click(panel().getByRole("button", { name: "Add a case for each" }));
    await waitFor(() => expect(saved().config.cases).toMatchObject([
      { id: "c1", values: ["SME"] }, { id: "c2", values: ["Retail"] }, { values: ["Corporate"] },
    ]));
  });

  it("turns into conditions that choose the same, with its connections, and warns before losing any on the way back", async () => {
    const { user, api, saved } = await open(workflow(BY_VALUE, ["case:c1", "case:c2"]));
    choose("d");
    await user.click(await panel().findByRole("radio", { name: /^By conditions/ }));
    await waitFor(() => expect(saved()).toMatchObject({
      config: { mode: "conditions", cases: [{ id: "c1", condition: "segment in ['SME', 'Corporate']" }, { id: "c2", condition: "segment == 'Retail'" }] },
      bindings: { segment: { parameter: "segment" } },
    }));
    expect(api.workflows.documents.wf_a.definition.edges).toHaveLength(5);
    await waitFor(() => expect(node("d")).toHaveTextContent("By conditions"));

    write(await panel().findByRole("textbox", { name: "Condition 2" }), "n_rows > 10");
    await waitFor(() => expect(saved().bindings).toEqual({ segment: { parameter: "segment" }, n_rows: SIZE }));
    await user.click(panel().getByRole("radio", { name: /^By value/ }));
    const warning = within(await screen.findByRole("dialog", { name: "Choose by value?" }));
    expect(warning.getByText("n_rows > 10")).toBeInTheDocument();
    await user.click(warning.getByRole("button", { name: "Cancel" }));
    expect(saved().config.mode).toBe("conditions");
    await user.click(panel().getByRole("radio", { name: /^By value/ }));
    await user.click(await screen.findByRole("button", { name: "Change the mode" }));
    await waitFor(() => expect(saved()).toMatchObject({
      config: { mode: "value", cases: [{ id: "c1", values: ["SME", "Corporate"] }, { id: "c2", values: [] }] },
      bindings: { value: { parameter: "segment" } },
    }));
  });

  it("puts a condition before another with its buttons, and the outputs follow", async () => {
    const { user, saved } = await open(workflow(BY_CONDITIONS, ["case:c1", "case:c2"]));
    choose("d");
    await user.click(await panel().findByRole("button", { name: "Move Large down" }));
    await waitFor(() => expect(saved().config.cases).toMatchObject([{ id: "c2" }, { id: "c1" }]));
    await waitFor(() => expect(outputs("d")[0]).toBe("Output n_rows > 10 of By size"));
    expect(panel().getByRole("button", { name: "Move Large down" })).toBeDisabled();
  });
});

describe("bringing branches together", () => {
  const select = (config: Record<string, unknown> = {}) => workflow(IF, ["true", "false"], { kind: "select", label: "Either", config });

  it("says when the only branch is optional", async () => {
    const { user, saved } = await open(select());
    expect(node("j")).toHaveTextContent("The only one that ran");
    choose("j");
    await user.click(await panel().findByRole("checkbox", { name: "Optional" }));
    await waitFor(() => expect(saved("j").config).toEqual({ optional: true }));
    await user.click(panel().getByRole("checkbox", { name: "Optional" }));
    await waitFor(() => expect(saved("j").config).toEqual({}));
  });

  it("proposes the columns of the branches, which can be changed", async () => {
    const { user, saved } = await open(select(), (state) => {
      state.dtypes = { balance: "float64" };
    });
    choose("j");
    const fill = await panel().findByRole("checkbox", { name: "Fill in columns" });
    await waitFor(() => expect(fill).toBeEnabled());
    await user.click(fill);
    await waitFor(() => expect(saved("j").config.expected_columns).toEqual([{ name: "balance", type: "float" }, { name: "city", type: "text" }]));
    await user.selectOptions(await panel().findByRole("combobox", { name: "Type of city" }), "Category");
    write(panel().getByRole("textbox", { name: "Name of the column balance" }), "total");
    await waitFor(() => expect(saved("j").config.expected_columns).toEqual([{ name: "total", type: "float" }, { name: "city", type: "category" }]));
    await user.click(await panel().findByRole("button", { name: "Add the missing one" }));
    await waitFor(() => expect(saved("j").config.expected_columns).toHaveLength(3));
    await user.click(panel().getByRole("button", { name: "Remove the column total" }));
    await waitFor(() => expect(saved("j").config.expected_columns).toHaveLength(2));
    await user.click(panel().getByRole("checkbox", { name: "Fill in columns" }));
    await waitFor(() => expect(saved("j").config).toEqual({}));
  });

  it("warns that the branches do not give the same columns, without stopping anything", async () => {
    const document = select();
    document.definition.nodes.push({ id: "s2", kind: "source", config: { source: "ciudades" } });
    document.definition.edges.find((edge) => edge.id === "d-b")!.from = { node: "s2", port: "dataset" };
    await open(document, (state) => {
      state.columns = { ventas: ["id", "fee"], ciudades: ["id"] };
    });
    choose("j");
    const note = within(await panel().findByRole("note", { name: "The branches do not give the same columns" }));
    expect(note.getByText("fee: missing in Second")).toBeInTheDocument();
  });

  it("lets a concat go on without the branches that did not run", async () => {
    const { user, saved } = await open(workflow(IF, ["true", "false"], { kind: "combine", label: "All", config: { operation: "concat", kwargs: {} } }));
    choose("j");
    expect(panel().queryByRole("checkbox", { name: "Fill in columns" })).toBeNull();
    await user.click(await panel().findByRole("checkbox", { name: "Allow skipped branches" }));
    await waitFor(() => expect(saved("j").config).toEqual({ operation: "concat", kwargs: {}, allow_skipped: true }));
    await user.click(await panel().findByRole("checkbox", { name: "Fill in columns" }));
    await waitFor(() => expect(saved("j").config.expected_columns).toHaveLength(2));
    await user.click(panel().getByRole("checkbox", { name: "Allow skipped branches" }));
    await waitFor(() => expect(saved("j").config).toEqual({ operation: "concat", kwargs: {} })); // they go with it
  });
});

describe("a run with decisions", () => {
  it("marks the output that was chosen, and says why the other branch did not run", async () => {
    const { user, api } = await open(workflow(IF, ["true", "false"]), (state) => {
      state.chosen = { d: "false" };
    });
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("a")).toHaveTextContent("Branch not chosen"));
    expect(node("d").querySelector("[data-chosen]")).toHaveTextContent("No");
    expect(node("b")).toHaveTextContent("Done");

    choose("d");
    expect(await results().findByText(/^Chose “No”, with n_rows = 42/)).toBeInTheDocument();
    choose("a");
    expect(await results().findByText("It did not run: “Enough” chose “No”, which is another branch.")).toBeInTheDocument();
    expect(results().queryByRole("alert")).toBeNull();
    await user.click(results().getByRole("button", { name: "See it anyway with a sample" }));
    expect(await results().findByRole("region", { name: "Rows of First" })).toBeInTheDocument();
    expect(results().getByText("Branch not chosen")).toBeInTheDocument();
    expect(node("a")).toHaveTextContent("Branch not chosen"); // what the run did stays on the canvas
    expect(api.calls.filter((call) => call.url.endsWith("/run")).map((call) => (call.body as { mode: string }).mode)).toEqual(["full", "preview"]);
    await user.selectOptions(results().getByRole("combobox", { name: "Result shown" }), "Complete");
    expect(await results().findByText(/^It did not run/)).toBeInTheDocument();

    await user.click(results().getByRole("tab", { name: "Logs" }));
    expect(await results().findAllByText(/It did not run: “Enough” chose “No”/)).toHaveLength(2);
    await user.click(results().getByRole("tab", { name: "History" }));
    expect(await results().findByText("Results of branches that did not run: one.")).toBeInTheDocument();
    expect(results().getByText(/^Enough: Chose “No”/)).toBeInTheDocument();
  });

  it("does not save the results of the branches that did not run, and says it", async () => {
    const { user } = await open(workflow(IF, ["true", "false"]));
    await user.click(screen.getByRole("button", { name: "Run" }));
    await user.click(await results().findByRole("button", { name: "Save results…" }));
    const save = within(await screen.findByRole("dialog", { name: "Save results" }));
    expect(save.getByText(/not saved because their branch did not run: two\./)).toBeInTheDocument();
    expect(save.queryByRole("checkbox", { name: /^two/ })).toBeNull();
  });

  it("shows a step of the other branch in a preview, marked as such", async () => {
    const { user } = await open(workflow(IF, ["true", "false"]));
    choose("b");
    await user.click(await results().findByRole("button", { name: "Preview it on a sample" }));
    expect(await results().findByText("Branch not chosen")).toBeInTheDocument();
    expect(results().getByText(/^This is not the chosen branch: “Enough” chose “Yes”/)).toBeInTheDocument();
    expect(await results().findByRole("region", { name: "Rows of Second" })).toBeInTheDocument();
  });

  it("says which branch a select took", async () => {
    const { user } = await open(workflow(IF, ["true", "false"], { kind: "select", label: "Either", config: {} }));
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("j")).toHaveTextContent("Done"));
    choose("j");
    expect(await results().findByText("The table comes from: First.")).toBeInTheDocument();
    expect(results().getByText("Did not run: Second.")).toBeInTheDocument();
  });
});
