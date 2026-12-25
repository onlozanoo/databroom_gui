import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RunRequest } from "../../api/workflowRuns";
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
  useWorkflowStore.setState({ open: {}, drafts: {}, inside: {}, rounds: {} });
  useResults.setState({ height: 240, collapsed: false, sampleRows: 1000 });
});

afterEach(() => vi.unstubAllGlobals());

const wire = (from: string, port: string, to: string, into = "input", order?: number) =>
  ({ id: `${from}-${to}`, from: { node: from, port }, to: { node: to, port: into }, ...(order === undefined ? {} : { order }) });

const BODY = {
  nodes: [
    { id: "r", kind: "loop_input", config: {} },
    { id: "k", kind: "operation", label: "Sorted", config: { operation: "sort_rows", kwargs: {} } },
    { id: "v", kind: "value", config: { measure: "max", column: "balance", type: "float" } },
    { id: "o", kind: "output", config: { name: "Clean" } },
    { id: "c", kind: "collection", config: { name: "tops", as: "dict", type: "float" }, bindings: { value: { node: "v" } } },
    { id: "p", kind: "show", config: { text: "{city}: done" }, bindings: { city: { parameter: "city" } } },
  ],
  edges: [wire("r", "dataset", "k"), wire("k", "result", "o"), wire("k", "result", "v")],
};

/** ventas -> a loop over its cities, called "Each city" -> an output. ``change``: of the settings of the loop. */
function workflow(change: Record<string, unknown> = {}): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    {
      id: "f", kind: "for_each", label: "Each city",
      config: { over: { kind: "groups", column: "city", type: "string" }, variable: "city", body: BODY, ...change },
    } as WorkflowNode,
    { id: "out", kind: "output", config: { name: "all" } },
  ];
  document.definition.edges = [wire("s", "dataset", "f"), wire("f", "out:o", "out")];
  document.presentation = {
    positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 120 }, out: { x: 0, y: 320 } },
    inside: { f: { positions: Object.fromEntries(BODY.nodes.map(({ id }, index) => [id, { x: (index % 2) * 300, y: index * 120 }])) } },
  };
  document.execution = { mode: "manual" };
  return document;
}

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const panel = () => within(screen.getByRole("region", { name: "Selection" }));
const results = () => within(screen.getByRole("region", { name: "Results" }));
const choose = (id: string) => fireEvent.click(node(id));
/** Type a text in a field that is kept when it is left. */
const write = (field: HTMLElement, text: string) => {
  fireEvent.change(field, { target: { value: text } });
  fireEvent.blur(field);
};

async function open(document: WorkflowDocument, change: (state: FakeWorkflows) => void = () => {}) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.columns = { ventas: ["balance", "city"] };
  const asked: RunRequest[] = [];
  api.workflows.holdRun = async (body) => void asked.push(body);
  change(api.workflows);
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("f")).not.toBeNull());
  const nodes = () => api.workflows.documents.wf_a.definition.nodes;
  const saved = (id = "f") => nodes().find((item) => item.id === id)!;
  const inner = (id: string) => (saved().config.body as { nodes: WorkflowNode[] }).nodes.find((item) => item.id === id)!;
  return { api, asked, nodes, saved, inner, user: userEvent.setup() };
}

const enter = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Open Each city" }));
  await waitFor(() => expect(node("r")).not.toBeNull());
};
const leave = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(within(screen.getByRole("navigation", { name: "Where you are" })).getByRole("button", { name: "Monthly" }));

describe("a loop on the canvas", () => {
  it("is added with an inside that works, and asks for its column", async () => {
    const { user, nodes } = await open(workflow());
    await user.click(screen.getByRole("button", { name: "Control" }));
    await user.click(await screen.findByRole("button", { name: "For Each: repeat by groups" }));
    await waitFor(() => expect(nodes()).toHaveLength(4));
    const made = nodes().at(-1)!;
    expect(made.config).toMatchObject({
      over: { kind: "groups", column: "" }, body: { nodes: [{ kind: "loop_input" }, { kind: "output", config: { name: "result" } }] },
    });
    expect(node(made.id)).toHaveTextContent("Its column is still to be chosen");
    expect(node("f")).toHaveTextContent("For each value of city");
    const outputs = [...node("f").querySelectorAll(".react-flow__handle.source")].map((handle) => handle.getAttribute("aria-label"));
    expect(outputs).toEqual(["Output Clean of Each city", "Output tops of Each city", "Output Summary of Each city"]);
  });

  it("opens with a double click, and what changes inside is of the loop", async () => {
    const { user, inner, saved, nodes } = await open(workflow());
    fireEvent.doubleClick(node("f"));
    await waitFor(() => expect(node("k")).not.toBeNull());
    expect(node("s")).toBeNull();
    expect(screen.getByText("Inside Each city")).toHaveFocus();
    choose("k");
    write(await panel().findByRole("textbox", { name: "Label" }), "By balance");
    await waitFor(() => expect(inner("k").label).toBe("By balance"));
    expect(nodes()).toHaveLength(3);

    // it is undone from outside too
    await leave(user);
    await waitFor(() => expect(node("s")).not.toBeNull());
    expect(node("f")).toHaveClass("selected");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(inner("k").label).toBe("Sorted"));
    expect(saved().label).toBe("Each city");
  });

  it("does not let another loop or data of its own in, and says why", async () => {
    const { user, inner, saved } = await open(workflow({ tables: ["rates"] }));
    await enter(user);
    await user.click(screen.getByRole("button", { name: "Control" }));
    const nested = await screen.findByRole("button", { name: "For Each: repeat by groups" });
    expect(nested).toHaveAttribute("aria-disabled", "true");
    await user.click(nested);
    expect(await screen.findByText(/^A loop cannot have another one inside\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sources" }));
    await user.click(await screen.findByRole("button", { name: "ventas" }));
    expect(await screen.findByText(/^A loop has no data of its own inside\./)).toBeInTheDocument();
    expect((saved().config.body as typeof BODY).nodes).toHaveLength(6);

    await user.click(screen.getByRole("button", { name: "Sources" }));
    await user.click(await screen.findByRole("button", { name: "Fixed table: rates" }));
    await waitFor(() => expect((saved().config.body as typeof BODY).nodes).toHaveLength(7));
    expect((saved().config.body as typeof BODY).nodes.at(-1)).toMatchObject({ kind: "loop_input", config: { input: "table:rates" } });
    expect(inner("r").config).toEqual({});
  });

  it("is not pasted in another one", async () => {
    const { user, saved } = await open(workflow());
    choose("f");
    fireEvent.keyDown(node("f"), { key: "c", ctrlKey: true });
    await enter(user);
    choose("k");
    fireEvent.keyDown(node("k"), { key: "v", ctrlKey: true });
    expect(await screen.findByText(/^A loop cannot have another one inside\./)).toBeInTheDocument();
    expect((saved().config.body as typeof BODY).nodes).toHaveLength(6);
  });

  it("says a problem of its inside from outside, and goes to it", async () => {
    const body = { ...BODY, edges: BODY.edges.slice(1) };
    const { user } = await open(workflow({ body }));
    await user.click(await screen.findByRole("button", { name: "1 problem" }));
    await user.click(await screen.findByRole("button", { name: /Inside “Each city”/ }));
    await waitFor(() => expect(node("k")).toHaveClass("selected"));
    expect(screen.getByText("Inside Each city")).toBeInTheDocument();
  });
});

describe("the settings of a loop", () => {
  it("call the value as the column, also inside, until it has a name of its own", async () => {
    const { user, saved, inner } = await open(workflow());
    choose("f");
    await panel().findByRole("option", { name: "balance" });
    await user.selectOptions(panel().getByRole("combobox", { name: "Column" }), "balance");
    await waitFor(() => expect(saved().config.variable).toBe("balance"));
    expect(inner("p").bindings).toEqual({ city: { parameter: "balance" } });
    write(panel().getByRole("textbox", { name: "Name of the value of the round" }), "año");
    expect(await screen.findByRole("alert")).toHaveTextContent("“año” cannot be used as a name");
    expect(panel().getByRole("textbox", { name: "Name of the value of the round" })).toHaveValue("balance");
    write(panel().getByRole("textbox", { name: "Name of the value of the round" }), "place");
    await waitFor(() => expect(saved().config.variable).toBe("place"));
    await user.selectOptions(panel().getByRole("combobox", { name: "Column" }), "city");
    await waitFor(() => expect(saved().config.over).toMatchObject({ column: "city" }));
    expect(saved().config.variable).toBe("place");
  });

  it("go over a list of values of its type", async () => {
    const { user, saved } = await open(workflow());
    choose("f");
    await user.click(await panel().findByRole("radio", { name: /A list of values/ }));
    await waitFor(() => expect(saved().config.over).toEqual({ kind: "values", type: "string", values: [] }));
    write(panel().getByRole("textbox", { name: "Values" }), "5\n10");
    await waitFor(() => expect(saved().config.over).toMatchObject({ values: ["5", "10"] }));
    await user.selectOptions(panel().getByRole("combobox", { name: "Type of the value" }), "Whole number");
    await waitFor(() => expect(saved().config.over).toEqual({ kind: "values", type: "integer", values: [5, 10] }));
    expect(node("f")).toHaveTextContent("For each value of a list (2)");
  });

  it("keep the values and their type when one is changed before the other is kept", async () => {
    const { user, saved } = await open(workflow());
    choose("f");
    await user.click(await panel().findByRole("radio", { name: /A list of values/ }));
    const type = await panel().findByRole("combobox", { name: "Type of the value" });
    const values = panel().getByRole("textbox", { name: "Values" });
    fireEvent.change(type, { target: { value: "integer" } });
    write(values, "5\n10");
    await waitFor(() => expect(saved().config.over).toEqual({ kind: "values", type: "integer", values: [5, 10] }));
    await waitFor(() => expect(values).toHaveValue("5\n10"));

    write(values, "5\n10\n20");
    fireEvent.change(type, { target: { value: "string" } });
    await waitFor(() => expect(saved().config.over).toEqual({ kind: "values", type: "string", values: ["5", "10", "20"] }));
  });

  it("try again a value refused for its type when the type is another", async () => {
    const { user, saved } = await open(workflow());
    choose("f");
    await user.click(await panel().findByRole("radio", { name: /A list of values/ }));
    const type = await panel().findByRole("combobox", { name: "Type of the value" });
    fireEvent.change(type, { target: { value: "integer" } });
    write(panel().getByRole("textbox", { name: "Values" }), "5\nmany");
    expect(await panel().findByRole("alert")).toHaveTextContent("many");
    expect(saved().config.over).toEqual({ kind: "values", type: "integer", values: [] });
    await user.selectOptions(type, "Text");
    await waitFor(() => expect(saved().config.over).toEqual({ kind: "values", type: "string", values: ["5", "many"] }));
    await waitFor(() => expect(panel().queryByRole("alert")).toBeNull());
  });

  it("go over the tables connected, called as they are on screen", async () => {
    const document = workflow();
    document.definition.nodes.push({ id: "t", kind: "operation", label: "Cleaned", config: { operation: "sort_rows", kwargs: {} } });
    document.definition.edges = [wire("s", "dataset", "t"), wire("t", "result", "f"), wire("f", "out:o", "out")];
    const { user, saved } = await open(document);
    choose("f");
    await user.click(await panel().findByRole("radio", { name: /Several tables/ }));
    await waitFor(() => expect(saved().config.over).toEqual({ kind: "tables", names: { "t:result": "Cleaned" } }));
    const name = await panel().findByRole("textbox", { name: "Name of the round of Cleaned" });
    write(name, "North");
    await waitFor(() => expect(saved().config.over).toEqual({ kind: "tables", names: { "t:result": "North" } }));
    write(panel().getByRole("textbox", { name: "Name of the round of Cleaned" }), "");
    await waitFor(() => expect(saved().config.over).toEqual({ kind: "tables", names: { "t:result": "Cleaned" } }));
  });

  it("have a limit of rounds and what to do when one fails", async () => {
    const { user, saved } = await open(workflow());
    choose("f");
    const most = await panel().findByRole("spinbutton", { name: "Most rounds" });
    expect(most).toHaveValue(100);
    write(most, "0");
    expect(await screen.findByRole("alert")).toHaveTextContent("It is a whole number from 1 to 10000.");
    expect(panel().getByRole("spinbutton", { name: "Most rounds" })).toHaveValue(100);
    write(panel().getByRole("spinbutton", { name: "Most rounds" }), "500");
    await waitFor(() => expect(saved().config.max_rounds).toBe(500));
    write(panel().getByRole("spinbutton", { name: "Most rounds" }), "100");
    await waitFor(() => expect("max_rounds" in saved().config).toBe(false)); // what goes without saying is not written
    await user.selectOptions(panel().getByRole("combobox", { name: "If a round fails" }), "Go on with the others");
    await waitFor(() => expect(saved().config.on_round_error).toBe("continue"));
    expect(panel().getByText(/^It gives what the others gave\./)).toBeInTheDocument();
  });

  it("name the fixed tables once each", async () => {
    const { user, saved } = await open(workflow({ tables: ["rates"] }));
    choose("f");
    await user.click(await panel().findByRole("button", { name: "Add a fixed table" }));
    await waitFor(() => expect(saved().config.tables).toEqual(["rates", "table"]));
    write(await panel().findByRole("textbox", { name: "Name of the fixed table table" }), "rates");
    expect(await screen.findByRole("alert")).toHaveTextContent("There is already a fixed table called rates.");
    await user.click(panel().getByRole("button", { name: "Remove the fixed table table" }));
    await waitFor(() => expect(saved().config.tables).toEqual(["rates"]));
  });

  it("say why it cannot be frozen", async () => {
    const { user } = await open(workflow());
    choose("f");
    await user.click(await screen.findByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("f")).toHaveTextContent("Done · 2 rounds"));
    expect(panel().getByText("Only a loop that gives a single table, with no other step using its summary, can be frozen.")).toBeInTheDocument();
  });
});

describe("what a loop gives", () => {
  it("is put together by rows or by columns, keeping only what is of each", async () => {
    const { user, inner } = await open(workflow());
    await enter(user);
    choose("o");
    write(await panel().findByRole("textbox", { name: "Column with the value of the round (optional)" }), "place");
    await waitFor(() => expect(inner("o").config).toEqual({ name: "Clean", round_column: "place" }));
    await user.selectOptions(panel().getByRole("combobox", { name: "Columns of the rounds" }), "All of them, with the missing ones empty");
    await waitFor(() => expect(inner("o").config).toEqual({ name: "Clean", round_column: "place", align: "union" }));
    await user.selectOptions(panel().getByRole("combobox", { name: "How the rounds go together" }), "A column for each round");
    await waitFor(() => expect(inner("o").config).toEqual({ name: "Clean", shape: "columns" }));
    await user.selectOptions(await panel().findByRole("combobox", { name: "Column its values come from" }), "balance");
    await waitFor(() => expect(inner("o").config).toEqual({ name: "Clean", shape: "columns", value: "balance" }));
    expect(panel().queryByRole("checkbox", { name: "balance" })).toBeNull();
    await user.click(panel().getByRole("checkbox", { name: "city" }));
    await waitFor(() => expect(inner("o").config).toEqual({ name: "Clean", shape: "columns", value: "balance", keys: ["city"] }));
  });

  it("can be a collection, whose type is that of its value", async () => {
    const { user, inner } = await open(workflow());
    await enter(user);
    choose("c");
    await user.selectOptions(await panel().findByRole("combobox", { name: "Gathered in" }), "A set");
    await waitFor(() => expect(inner("c").config).toMatchObject({ as: "set", type: "float" }));
    await user.click(panel().getByRole("button", { name: /^Take .* from somewhere else$|^Change/ }));
    const asked = within(await screen.findByRole("dialog"));
    await user.selectOptions(asked.getByRole("combobox", { name: "It comes from" }), "A parameter");
    await user.selectOptions(asked.getByRole("combobox", { name: "Parameter" }), "value of the round (city)");
    await user.click(asked.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(inner("c")).toMatchObject({ config: { type: "string" }, bindings: { value: { parameter: "city" } } }));
  });
});

describe("the rounds of a run", () => {
  const FAILING = (state: FakeWorkflows) => {
    state.rounds.f = {
      values: ["Cali", "Pasto", "Neiva"], failing: { 2: { node: "k", message: "column 'x' not found in 'k'" } },
      shown: { p: (value) => `${String(value)}: done` }, taken: { c: (value) => `top of ${String(value)}` },
    };
  };
  const run = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Run" }));

  it("are told one by one, with what each showed, and lead inside", async () => {
    const { user, asked } = await open(workflow({ on_round_error: "continue" }), FAILING);
    await run(user);
    await waitFor(() => expect(node("f")).toHaveTextContent("Done, with warnings · 2 of 3 rounds"));
    choose("f");
    expect(await results().findByText("1 of 3 rounds failed: what there is comes from the others.")).toBeInTheDocument();
    await user.click(results().getByRole("tab", { name: "Rounds" }));
    const table = within(results().getByRole("region", { name: "How each round went" }));
    expect(table.getAllByRole("row").map((row) => row.textContent)).toEqual([
      "RoundValueStateRows in CleanShownDetailsSee it inside", "1CaliDone100Cali: done",
      "2PastoFailed–In “Sorted”: column 'x' not found in 'Sorted'", "3NeivaDone102Neiva: done",
    ]);
    await user.click(results().getByRole("tab", { name: "Logs" }));
    expect(results().getByText("Round 3 (Neiva): Neiva: done")).toBeInTheDocument();

    // inside, with the round and the node that failed
    await user.click(results().getByRole("tab", { name: "Rounds" }));
    await user.click(within(results().getByRole("region", { name: "How each round went" })).getByRole("button", { name: "See round 2 inside: Pasto" }));
    await waitFor(() => expect(node("k")).toHaveClass("selected"));
    expect(screen.getByRole("combobox", { name: "Round shown" })).toHaveDisplayValue("2 · Pasto");
    await user.click(screen.getByRole("button", { name: "Run the round" }));
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1]).toMatchObject({ mode: "full", loop: "f", rounds: { f: "Pasto" } });
    await waitFor(() => expect(node("k")).toHaveTextContent("Done · 250 rows"));
    expect(screen.queryByRole("button", { name: "Save results…" })).toBeNull();
    expect(results().queryByRole("tab", { name: "History" })).toBeNull();
    choose("c");
    expect(await results().findByText("In this round it takes: 42")).toBeInTheDocument();

    // another round has not run yet
    await user.selectOptions(screen.getByRole("combobox", { name: "Round shown" }), "3 · Neiva");
    await waitFor(() => expect(node("k")).not.toHaveTextContent("250 rows"));
  });

  it("stop the loop with the first that fails", async () => {
    const { user } = await open(workflow(), FAILING);
    await run(user);
    await waitFor(() => expect(node("f")).toHaveTextContent("Failed"));
    choose("f");
    expect(await results().findByRole("alert")).toHaveTextContent(
      "Round 2 of 3 failed (Pasto). In “Sorted”: column 'x' not found in 'Sorted'",
    );
    await user.click(results().getByRole("button", { name: "See it inside" }));
    await waitFor(() => expect(node("k")).toHaveClass("selected"));
  });

  it("have the rows of all of them or of one, and the values gathered", async () => {
    const { user, api } = await open(workflow(), (state) => {
      state.rounds.f = { values: ["Cali", "Pasto"], taken: { c: (value) => `top of ${String(value)}` } };
    });
    await run(user);
    await waitFor(() => expect(node("f")).toHaveTextContent("Done · 2 rounds"));
    choose("f");
    const table = () => results().findByRole("region", { name: "Rows of Clean" });
    expect(await table()).not.toHaveTextContent("round 2");
    await user.selectOptions(results().getByRole("combobox", { name: "Rows of" }), "2 · Pasto");
    await waitFor(async () => expect(await table()).toHaveTextContent("round 2"));
    await user.selectOptions(results().getByRole("combobox", { name: "Show" }), "tops");
    expect(results().getByRole("region", { name: "Values of tops" })).toHaveTextContent("Calitop of CaliPastotop of Pasto");
    await user.click(results().getByRole("tab", { name: "Schema" }));
    expect(results().getByText("It is a collection of values: it has no columns.")).toBeInTheDocument();
    await user.click(results().getByRole("tab", { name: "History" }));
    expect(await results().findByText(/2 rounds\./)).toBeInTheDocument();
    expect(api.workflows.runs.wf_a.full).toBeDefined();
  });

  it("run one at a time in a preview, the one that is chosen", async () => {
    const { user, asked } = await open(workflow(), (state) => { state.rounds.f = { values: ["Cali", "Pasto", "Neiva"] }; });
    choose("f");
    await user.click(screen.getByRole("button", { name: "Run a part, and when it runs" }));
    await user.click(await screen.findByRole("menuitem", { name: "Preview “Each city” on a sample" }));
    await waitFor(() => expect(node("f")).toHaveTextContent("1 of 3 rounds"));
    await user.selectOptions(await results().findByRole("combobox", { name: "Round of the preview" }), "3 · Neiva");
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1]).toMatchObject({ mode: "preview", scope: "until", targets: ["f"], rounds: { f: "Neiva" } });
    await user.click(results().getByRole("tab", { name: "Rounds" }));
    expect(await results().findByText("A preview runs a single round, of 3.")).toBeInTheDocument();
  });

  it("cannot run while something outside is wrong", async () => {
    const { user } = await open(workflow({ over: { kind: "groups", column: "", type: "string" } }));
    await enter(user);
    expect(screen.getByText(/^No round can run yet: /)).toBeInTheDocument();
    choose("k");
    expect(node("k")).not.toHaveTextContent("Ready");
  });
});

describe("what shows something", () => {
  it("is also outside a loop, and asks for the values of its text", async () => {
    const document = workflow();
    document.definition.nodes.push({ id: "w", kind: "show", label: "Say it", config: {} });
    document.definition.edges.push(wire("s", "dataset", "w"));
    const { user, saved } = await open(document);
    expect(node("w")).toHaveTextContent("Nothing to show yet");
    choose("w");
    write(await panel().findByRole("textbox", { name: "Text" }), "{total:,} rows");
    await waitFor(() => expect(saved("w").config).toEqual({ text: "{total:,} rows" }));
    expect(await panel().findByText("“total” has no value.")).toBeInTheDocument();
    write(panel().getByRole("spinbutton", { name: "Rows of its table to show" }), "51");
    expect(await screen.findByRole("alert")).toHaveTextContent("It is a whole number from 0 to 50.");
    write(panel().getByRole("spinbutton", { name: "Rows of its table to show" }), "2");
    await waitFor(() => expect(saved("w").config).toEqual({ text: "{total:,} rows", rows: 2 }));
    write(panel().getByRole("textbox", { name: "Text" }), "All of them");
    await waitFor(() => expect(saved("w").config.text).toBe("All of them"));
    await user.click(screen.getByRole("button", { name: "Run" }));
    const shown = await results().findByRole("region", { name: "What Say it shows" });
    expect(shown).toHaveTextContent("All of themFirst 2 of 250 rowsamount1null");
    expect(results().getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Preview", "Code", "Logs", "History"]);
  });
});
