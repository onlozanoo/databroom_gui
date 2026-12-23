import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import "../../test/flow";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { INSPECTOR_STORAGE_KEY, useInspector } from "./inspectorSize";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useWorkflowStore.setState({ open: {}, drafts: {} });
  useInspector.setState({ width: 260, collapsed: false });
});

afterEach(() => vi.unstubAllGlobals());

/** ventas -> ``step`` (and clientes -> its right input, for a join) -> output. */
function flow(step: { kind: string; config: Record<string, unknown> }): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  const join = step.config.operation === "join";
  const nodes: WorkflowNode[] = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { ...step, id: "f" },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  if (join) nodes.push({ id: "c", kind: "source", config: { source: "clientes" } });
  document.definition.nodes = nodes;
  const wire = (from: string, to: string, port: string) => ({
    id: `${from}-${to}`, from: { node: from, port: from === "f" ? "result" : "dataset" }, to: { node: to, port },
  });
  document.definition.edges = [
    wire("s", "f", join ? "left" : "input"), wire("f", "o", "input"), ...(join ? [wire("c", "f", "right")] : []),
  ];
  document.presentation = { positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, o: { x: 0, y: 320 } } };
  return document;
}

const operation = (name: string, kwargs: Record<string, unknown> = {}) =>
  ({ kind: name === "join" ? "combine" : "operation", config: { operation: name, kwargs } });

async function open(document: WorkflowDocument) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.columns = { ventas: ["amount", "region"], clientes: ["region", "segment"] };
  renderAt("/m/pipeline-builder");
  const user = userEvent.setup();
  await waitFor(() => expect(node("f")).not.toBeNull());
  fireEvent.click(node("f"));
  await screen.findByRole("region", { name: "Selection" });
  return { api, user };
}

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const panel = () => screen.getByRole("region", { name: "Selection" });
const config = (api: ReturnType<typeof installFakeApi>) =>
  api.workflows.documents.wf_a.definition.nodes.find((item) => item.id === "f")!.config;
const puts = (api: ReturnType<typeof installFakeApi>) => api.calls.filter((call) => call.method === "PUT").length;

type Way = "node" | "panel" | "dialog";
const WAYS: Way[] = ["node", "panel", "dialog"];

/** Where the fields of that way are; the dialog is opened from the panel. */
async function fields(way: Way, user: ReturnType<typeof userEvent.setup>) {
  if (way === "node") return within(node("f"));
  if (way === "panel") return within(panel());
  await user.click(within(panel()).getByRole("button", { name: "Configure…" }));
  return within(screen.getByRole("dialog"));
}

/** Leave what was typed: the dialog keeps it with its button, the others when the field is left. */
async function finish(way: Way, user: ReturnType<typeof userEvent.setup>) {
  if (way === "dialog") await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  else await user.tab();
}

describe("configuring a node", () => {
  it.each(WAYS)("gives the same parameters from the %s", async (way) => {
    const { api, user } = await open(flow(operation("filter_rows")));
    const scope = await fields(way, user);
    await user.type(scope.getByRole("textbox", { name: "where" }), "amount > 100");
    if (way !== "dialog") {
      await user.tab();
      await waitFor(() => expect(config(api).kwargs).toEqual({ where: "amount > 100" }));
    }
    await user.click(scope.getByRole("checkbox", { name: "keep" }));
    if (way === "dialog") await finish(way, user);
    await waitFor(() => expect(config(api).kwargs).toEqual({ where: "amount > 100", keep: false }));
    expect(config(api).operation).toBe("filter_rows");
    if (way === "dialog") expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each(WAYS)("refuses in the %s what Core finds wrong, without saving or running it", async (way) => {
    const { api, user } = await open(flow(operation("filter_rows", { where: "amount > 1" })));
    const scope = await fields(way, user);
    const where = scope.getByRole("textbox", { name: "where" });
    await user.clear(where);
    await user.type(where, "amount >");
    await finish(way, user);
    expect(await scope.findByText(/Syntax error/)).toBeInTheDocument();
    expect(where).toHaveValue("amount >"); // what was typed stays, to correct it
    expect(config(api).kwargs).toEqual({ where: "amount > 1" });
    expect(puts(api)).toBe(0);
  });

  it.each(["panel", "dialog"] as Way[])("refuses in the %s a number that is not one", async (way) => {
    const { api, user } = await open(flow(operation("join", { on: ["region"] })));
    const scope = await fields(way, user);
    await user.type(scope.getByRole("spinbutton", { name: /^max_rows/ }), "1.5");
    await finish(way, user);
    expect(await scope.findByText("Must be a whole number.")).toBeInTheDocument();
    expect(config(api).kwargs).toEqual({ on: ["region"] });
    expect(puts(api)).toBe(0);
  });

  it("offers the columns that reach each input", async () => {
    const { user } = await open(flow(operation("join")));
    await user.click(within(panel()).getByRole("button", { name: "Configure…" }));
    const dialog = within(screen.getByRole("dialog"));
    const offered = async (name: string) => within(await dialog.findByRole("group", { name: new RegExp(`^${name}\\b`) }))
      .queryAllByRole("checkbox").map((box) => box.closest("label")!.textContent);
    await waitFor(async () => expect(await offered("left_on")).toEqual(["amount", "region"]));
    expect(await offered("right_on")).toEqual(["region", "segment"]);
    expect(await offered("on")).toEqual(["amount", "region", "segment"]);
  });

  it("keeps a column already chosen that the input no longer has", async () => {
    const { api, user } = await open(flow(operation("drop_columns", { columns: ["gone"] })));
    const list = within(panel());
    await user.click(await list.findByRole("checkbox", { name: "region" }));
    await waitFor(() => expect(config(api).kwargs).toEqual({ columns: ["gone", "region"] }));
    expect(list.getByRole("checkbox", { name: "gone" })).toBeChecked();
  });

  it("says why the columns are not known", async () => {
    const document = flow(operation("drop_columns"));
    document.definition.edges = document.definition.edges.filter((edge) => edge.to.node !== "f");
    await open(document);
    expect(await within(panel()).findByText("Connect an input to choose its columns.")).toBeInTheDocument();
  });

  it("edits a mapping in the dialog, and the panel says what it holds", async () => {
    const { api, user } = await open(flow(operation("rename_columns")));
    await user.click(within(panel()).getByRole("button", { name: "Edit mapping" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByRole("combobox", { name: "Key 1" }), "amount");
    await user.type(dialog.getByRole("textbox", { name: "Value 1" }), "total");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(config(api).kwargs).toEqual({ mapping: { amount: "total" } }));
    expect(within(panel()).getByText("amount → total")).toBeInTheDocument();
  });

  it("asks in the dialog for what is required, and Cancel leaves the node as it was", async () => {
    const { api, user } = await open(flow(operation("filter_rows")));
    await user.click(within(panel()).getByRole("button", { name: "Configure…" }));
    let dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByText("Required.")).toBeInTheDocument();
    await user.type(dialog.getByRole("textbox", { name: "where" }), "amount > 3");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(puts(api)).toBe(0);
    await user.click(within(panel()).getByRole("button", { name: "Configure…" }));
    dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("textbox", { name: "where" })).toHaveValue("");
  });

  it("keeps both of two changes made one right after the other", async () => {
    const { api, user } = await open(flow(operation("filter_rows", { where: "amount > 1" })));
    const list = within(panel());
    const where = list.getByRole("textbox", { name: "where" });
    await user.clear(where);
    await user.type(where, "amount > 2");
    await user.click(list.getByRole("checkbox", { name: "keep" })); // leaves the text and changes the box at once
    await waitFor(() => expect(config(api).kwargs).toEqual({ where: "amount > 2", keep: false }));
  });

  it("undoes what was just typed when Undo takes the focus", async () => {
    const { api, user } = await open(flow(operation("filter_rows", { where: "amount > 1" })));
    const list = within(panel());
    await user.click(list.getByRole("checkbox", { name: "keep" }));
    await waitFor(() => expect(puts(api)).toBe(1));
    const where = list.getByRole("textbox", { name: "where" });
    await user.clear(where);
    await user.type(where, "amount > 2");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(config(api).kwargs).toEqual({ where: "amount > 1", keep: false }));
    expect(where).toHaveValue("amount > 1");
  });

  it("shows the parameters of an operation this version does not know as they are", async () => {
    await open(flow(operation("my_function", { limit: 3 })));
    expect(within(panel()).getByText("limit")).toBeInTheDocument();
    expect(within(panel()).queryByRole("button", { name: "Configure…" })).not.toBeInTheDocument();
  });

  it("collapses the panel and gives it another width, and remembers both", async () => {
    const { user } = await open(flow(operation("filter_rows")));
    const separator = screen.getByRole("separator", { name: "Resize the selection panel" });
    expect(separator).toHaveAttribute("aria-valuenow", "260");
    separator.focus();
    await user.keyboard("{ArrowLeft}");
    expect(separator).toHaveAttribute("aria-valuenow", "276");
    await user.click(screen.getByRole("button", { name: "Hide the selection panel" }));
    expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();
    expect(within(panel()).queryByRole("textbox")).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(INSPECTOR_STORAGE_KEY)!)).toEqual({ width: 276, collapsed: true });
    await user.click(screen.getByRole("button", { name: "Show the selection panel" }));
    expect(within(panel()).getByRole("textbox", { name: "where" })).toBeInTheDocument();
  });
});
