import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { useCodeWorkspace } from "../../code/store";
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
  useCodeWorkspace.setState({ language: "broom", drafts: {}, scripts: [], active: "generated", codeSource: null, codeWorkflow: null });
});

afterEach(() => vi.unstubAllGlobals());

const wire = (from: string, port: string, to: string, into = "input") =>
  ({ id: `${from}-${to}`, from: { node: from, port }, to: { node: to, port: into } });

/** ventas -> two steps, each one on its own -> two outputs. */
function workflow(): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { id: "a", kind: "operation", label: "Sorted", config: { operation: "sort_rows", kwargs: {} } },
    { id: "b", kind: "operation", label: "Filled", config: { operation: "handle_missing", kwargs: {} } },
    { id: "x", kind: "output", config: { name: "first" } },
    { id: "y", kind: "output", config: { name: "second" } },
  ];
  document.definition.edges = [
    wire("s", "dataset", "a"), wire("s", "dataset", "b"), wire("a", "result", "x"), wire("b", "result", "y"),
  ];
  document.presentation = {
    positions: { s: { x: 0, y: 0 }, a: { x: 0, y: 120 }, b: { x: 300, y: 120 }, x: { x: 0, y: 240 }, y: { x: 300, y: 240 } },
  };
  document.execution = { mode: "manual" };
  return document;
}

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const choose = (id: string) => fireEvent.click(node(id));
const results = () => within(screen.getByRole("region", { name: "Results" }));
const shown = () => results().getByRole("combobox", { name: "What to show" }) as HTMLSelectElement;
const options = () => within(shown()).getAllByRole("option").map((option) => option.textContent);
const written = () => results().getByRole("textbox", { name: /script of the workflow/ }).textContent ?? "";
const dialog = () => within(screen.getByRole("dialog"));

async function open(document = workflow(), change: (state: FakeWorkflows) => void = () => {}) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.columns = { ventas: ["balance", "city"] };
  change(api.workflows);
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node(document.definition.nodes[0].id)).not.toBeNull());
  await screen.findByRole("region", { name: "Results" });
  const user = userEvent.setup();
  await user.click(results().getByRole("tab", { name: "Code" }));
  const saved = () => api.workflows.documents.wf_a;
  return { api, user, saved, asked: api.workflows.code.asked };
}

describe("the code of a workflow beside its results", () => {
  it("is the whole script without a step selected, and needs no run", async () => {
    const { asked } = await open();
    await waitFor(() => expect(written()).toContain("# Sorted"));
    expect(written()).toContain("# second");
    expect(options()).toEqual(["The whole workflow"]);
    expect(asked).toEqual([expect.objectContaining({ scope: "all", targets: [], language: "broom", automatic: true })]);
  });

  it("of a step are its own lines, taken from the whole script", async () => {
    const { user, asked } = await open();
    await waitFor(() => expect(written()).toContain("# Sorted"));
    choose("a");
    await waitFor(() => expect(written()).toBe("# Sorteda = operation()"));
    expect(shown().value).toBe("step");
    expect(options()).toEqual([
      "Only “Sorted”", "“Sorted” and what it needs", "“Sorted”, what uses it and what they need", "The whole workflow",
    ]);
    expect(asked).toHaveLength(1);
    // those lines do not run on their own
    expect(results().getByRole("button", { name: "Save as script…" })).toBeDisabled();
    expect(results().getByRole("button", { name: "Export notebook…" })).toHaveAttribute("title", expect.stringContaining("do not run on their own"));

    await user.selectOptions(shown(), "“Sorted” and what it needs");
    await waitFor(() => expect(written()).toContain("# ventas"));
    expect(written()).not.toContain("# Filled");
    expect(asked.at(-1)).toMatchObject({ scope: "until", targets: ["a"] });
    expect(results().getByTestId("step-lines")).toHaveTextContent("“Sorted”: lines 7–8 of the code, marked in the editor.");
    expect(results().getByRole("button", { name: "Save as script…" })).toBeEnabled();

    await user.selectOptions(shown(), "“Sorted”, what uses it and what they need");
    await waitFor(() => expect(written()).toContain("# first"));
    expect(asked.at(-1)).toMatchObject({ scope: "branch", targets: ["a"] });
  });

  it("is that of the steps selected with what they need", async () => {
    const { user, asked } = await open();
    await waitFor(() => expect(written()).toContain("# Sorted"));
    choose("a");
    fireEvent.keyDown(window.document, { key: "Control", ctrlKey: true });
    fireEvent.click(node("b"), { ctrlKey: true });
    fireEvent.keyUp(window.document, { key: "Control" });
    await waitFor(() => expect(options()).toEqual(["The 2 selected steps and what they need", "The whole workflow"]));
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ scope: "selection", targets: ["a", "b"] }));
    await waitFor(() => expect(written()).toContain("# Filled"));
    expect(written()).not.toContain("# second");
    await user.selectOptions(shown(), "The whole workflow");
    await waitFor(() => expect(written()).toContain("# second"));
  });

  it("of a step can be seen when another one is not ready", async () => {
    const document = workflow();
    document.definition.edges = document.definition.edges.filter((edge) => edge.to.node !== "y");
    const { asked } = await open(document, (state) => {
      state.code.refuse = (body) => (body.scope === "all"
        ? { code: "workflow_missing_input", status: 422, details: { node_id: "y" } } : null);
    });
    expect(await results().findByRole("alert")).toHaveTextContent("Could not generate the code: An input is not connected");
    choose("a");
    await waitFor(() => expect(written()).toBe("# Sorteda = operation()"));
    expect(asked.at(-1)).toMatchObject({ scope: "until", targets: ["a"] });
  });

  it("changes with the workflow, and not with how it is drawn", async () => {
    const { user, asked, saved } = await open();
    await waitFor(() => expect(written()).toContain("# first"));
    choose("x");
    fireEvent.keyDown(node("x"), { key: "ArrowRight" });
    await waitFor(() => expect(saved().presentation!.positions!.x.x).not.toBe(0));
    await user.selectOptions(shown(), "The whole workflow");
    expect(asked).toHaveLength(1);
    const name = within(screen.getByRole("region", { name: "Selection" })).getByLabelText("Name of the result");
    fireEvent.change(name, { target: { value: "best" } });
    fireEvent.blur(name);
    await waitFor(() => expect(written()).toContain("# best"));
    expect(asked).toHaveLength(2);
  });

  it("says what a language cannot write and what the script does in another way", async () => {
    const { user, api } = await open(workflow(), (state) => {
      state.code.problems = { b: "it uses 'a' in a way of its own", x: "in English" };
      state.code.reasons = { x: "rules" };
      state.code.notes = [
        { code: "no_retry", text: "in English", values: { node: "a" } }, { code: "new_one", text: "Something Core added", values: {} },
      ];
    });
    await waitFor(() => expect(written()).toContain("# Sorted"));
    await user.selectOptions(results().getByRole("combobox", { name: "Language" }), "pandas");
    const notices = await results().findByRole("list", { name: "About this code" });
    await waitFor(() => expect(notices).toHaveTextContent("“Filled” cannot be written in Python (pandas): the script stops there"));
    expect(notices).toHaveTextContent("it uses 'Sorted' in a way of its own");
    expect(notices).toHaveTextContent("“Sorted”: the script does not try again when it fails.");
    expect(notices).toHaveTextContent("Something Core added");
    expect(notices).toHaveTextContent("It checks the rules of a table, which only the Python scripts do.");
    expect(notices).not.toHaveTextContent("in English");
    choose("b");
    await waitFor(() => expect(within(results().getByRole("list", { name: "About this code" })).getAllByRole("listitem")).toHaveLength(1));
    expect(results().getByRole("list", { name: "About this code" })).toHaveTextContent("“Filled” cannot be written in Python (pandas). it uses");
    expect(api.workflows.code.asked.at(-1)!.language).toBe("pandas");
  });

  it("waits to be asked for when it would read a lot, and lets the code of functions be reviewed", async () => {
    let trusted = false;
    const { user, asked } = await open(workflow(), (state) => {
      state.code.refuse = (body) => (body.automatic ? { code: "automatic_limit", details: { bytes: 900 * 2 ** 20, limit: 200 * 2 ** 20 } }
        : trusted ? null
        : { code: "untrusted_code", details: { functions: [{ name: "mine", source: "def mine(df): ...", sha256: "a".repeat(64) }] } });
    });
    expect(await results().findByText(/all the data is read: 900.* over the 200/)).toBeInTheDocument();
    await user.click(results().getByRole("button", { name: "Write the code" }));
    await user.click(await results().findByRole("button", { name: "Review code" }));
    const review = within(await screen.findByRole("dialog"));
    await user.click(review.getByRole("checkbox"));
    trusted = true;
    await user.click(review.getByRole("button", { name: "Allow and run" }));
    await waitFor(() => expect(written()).toContain("# Sorted"));
    expect(asked.map((body) => body.automatic)).toEqual([true, false, false]);
  });

  it("can be copied, saved as a script of the project and exported as a notebook", async () => {
    const { user, api } = await open();
    await waitFor(() => expect(written()).toContain("# Sorted"));
    await user.click(results().getByRole("button", { name: "Save as script…" }));
    expect(dialog().getByRole("textbox", { name: "Name" })).toHaveValue("Monthly");
    await user.click(dialog().getByRole("button", { name: "Save" }));
    expect(await dialog().findByText(/scripts\\Monthly\.py/)).toBeInTheDocument();
    expect(api.project!.manifest.scripts).toMatchObject([{ name: "Monthly", dataset: null, language: "broom" }]);
    await user.click(dialog().getAllByRole("button", { name: "Close" }).at(-1)!);

    choose("a");
    await user.selectOptions(shown(), "“Sorted” and what it needs");
    await waitFor(() => expect(results().getByRole("button", { name: "Export notebook…" })).toBeEnabled());
    await user.click(results().getByRole("button", { name: "Export notebook…" }));
    expect(dialog().getByRole("textbox", { name: "Name" })).toHaveValue("Sorted");
    await user.click(dialog().getByRole("button", { name: "Export" }));
    expect(await dialog().findByText(/scripts\\Sorted\.ipynb/)).toBeInTheDocument();
    const file = Object.entries(api.scriptFiles).find(([path]) => path.endsWith("Sorted.ipynb"))!;
    expect(JSON.parse(file[1])).toEqual({ language: "broom", scope: "until", targets: ["a"] });
    await user.click(dialog().getAllByRole("button", { name: "Close" }).at(-1)!);

    await user.selectOptions(results().getByRole("combobox", { name: "Language" }), "tsql");
    await waitFor(() => expect(written()).toContain("SQL Server"));
    expect(results().getByRole("button", { name: "Export notebook…" })).toBeDisabled();
  });

  it("opens in the Code module with the part that is shown", async () => {
    const { user } = await open();
    await waitFor(() => expect(written()).toContain("# Sorted"));
    choose("b");
    await user.click(results().getByRole("button", { name: "Open in Code" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Monthly" })).toBeInTheDocument();
    expect(useCodeWorkspace.getState().codeWorkflow).toEqual({ id: "wf_a", part: { scope: "until", targets: ["b"] } });
    const steps = await screen.findByRole("navigation", { name: "Steps" });
    await waitFor(() => expect(within(steps).getAllByRole("button").map((item) => item.textContent)).toEqual(["1ventas", "2Filled"]));
  });

  it("of what is inside a loop are its lines in the script, which goes with the loop", async () => {
    const document = workflow();
    document.definition.nodes[1] = {
      id: "a", kind: "for_each", label: "Each city", config: {
        over: { kind: "groups", column: "city", type: "string" }, variable: "city",
        body: {
          nodes: [
            { id: "r", kind: "loop_input", config: {} },
            { id: "k", kind: "operation", label: "Clean", config: { operation: "sort_rows", kwargs: {} } },
            { id: "o", kind: "output", config: { name: "rows" } },
          ],
          edges: [wire("r", "dataset", "k"), wire("k", "result", "o")],
        },
      },
    } as WorkflowNode;
    document.definition.edges[2] = wire("a", "out:o", "x");
    const { user, asked } = await open(document);
    await waitFor(() => expect(written()).toContain("# Each city"));
    await user.click(screen.getByRole("button", { name: "Open Each city" }));
    await waitFor(() => expect(node("k")).not.toBeNull());
    expect(results().getByRole("tab", { name: "Code" })).toHaveAttribute("aria-selected", "true"); // it is still seen
    expect(options()).toEqual(["“Each city” and what it needs", "The whole workflow"]);
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ scope: "until", targets: ["a"] }));
    choose("k");
    await waitFor(() => expect(written()).toBe("# Clean    k = operation()"));
    expect(options()[0]).toBe("Only “Clean”");
  });
});

describe("the order of the steps in the script", () => {
  const names = () => within(dialog().getByRole("list", { name: "Steps, in the order of the script" })).getAllByRole("listitem")
    .map((item) => (within(item).queryByRole("combobox") as HTMLSelectElement | null)?.selectedOptions[0].textContent
      ?? item.textContent!.replace(/^\d+/, ""));
  const order = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(results().getByRole("button", { name: "Order…" }));
    await waitFor(() => expect(names()).toHaveLength(5));
  };

  it("is chosen where several could go, and can be undone", async () => {
    const { user, saved } = await open();
    await waitFor(() => expect(written()).toContain("# Sorted"));
    await order(user);
    expect(names()).toEqual(["ventas", "Sorted", "Filled", "first", "second"]);
    expect(dialog().getByRole("button", { name: "Use this order" })).toBeDisabled();
    await user.click(dialog().getByRole("radio", { name: /^Assisted/ }));
    await user.selectOptions(await dialog().findByRole("combobox", { name: "Step 2" }), "Filled");
    await waitFor(() => expect(names()).toEqual(["ventas", "Filled", "Sorted", "first", "second"]));
    await user.selectOptions(dialog().getByRole("combobox", { name: "Step 3" }), "second");
    await waitFor(() => expect(names()).toEqual(["ventas", "Filled", "second", "Sorted", "first"]));
    await user.click(dialog().getByRole("button", { name: "Use this order" }));
    await waitFor(() => expect(saved().export_preferences).toEqual({ order_mode: "assisted", preferred_order: ["s", "b", "y"] }));
    await waitFor(() => expect(written()).toMatch(/# Filled.*# second.*# Sorted/));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(written()).toMatch(/# Sorted.*# Filled/));
    expect(saved().export_preferences).toBeUndefined();
  });

  it("is made by hand, but never against what a step needs", async () => {
    const { user, saved } = await open();
    await waitFor(() => expect(written()).toContain("# Sorted"));
    await order(user);
    await user.click(dialog().getByRole("radio", { name: /^Manual/ }));
    await user.click(dialog().getByRole("button", { name: "Move Filled up" }));
    expect(names()).toEqual(["ventas", "Filled", "Sorted", "first", "second"]);
    expect(dialog().getByText("Filled was moved to position 2.")).toBeInTheDocument();
    await user.click(dialog().getByRole("button", { name: "Move Filled up" }));
    expect(names()).toEqual(["ventas", "Filled", "Sorted", "first", "second"]);
    expect(dialog().getByText("“Filled” needs “ventas”, so it goes after it.")).toBeInTheDocument();
    await user.click(dialog().getByRole("button", { name: "Move Sorted down" }));
    expect(dialog().getByText("“first” needs “Sorted”, so it cannot go further down.")).toBeInTheDocument();
    await user.click(dialog().getByRole("button", { name: "Use this order" }));
    await waitFor(() => expect(saved().export_preferences).toEqual({ order_mode: "manual", preferred_order: ["s", "b", "a", "x", "y"] }));
  });

  it("is put right when the workflow has changed, and says how", async () => {
    const document = workflow();
    document.export_preferences = { order_mode: "manual", preferred_order: ["gone", "s", "b", "y", "x", "a"], later: 1 };
    const { user, saved } = await open(document);
    await waitFor(() => expect(written()).toContain("# Sorted"));
    expect(results().getByRole("list", { name: "About this code" })).toHaveTextContent("The workflow changed after its order was chosen");
    await order(user);
    const note = dialog().getByText(/it was put right/);
    expect(note).toHaveTextContent("1 step is no longer there. Moved after what they need: “first”.");
    await user.click(dialog().getByRole("button", { name: "Use this order" }));
    await waitFor(() => expect(saved().export_preferences).toEqual(
      { order_mode: "manual", preferred_order: ["s", "b", "y", "a", "x"], later: 1 },
    ));
    await waitFor(() => expect(results().queryByRole("list", { name: "About this code" })).toBeNull());
  });
});
