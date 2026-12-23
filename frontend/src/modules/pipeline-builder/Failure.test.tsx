import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ErrorRule, WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow, WORKFLOW_CATALOG } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { nodeStates, useResults } from "./execution";
import { applyGraphEdit, portsOf, toFlow } from "./graphAdapter";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  useWorkflowStore.setState({ open: {}, drafts: {} });
  useResults.setState({ height: 240, collapsed: false, sampleRows: 1000 });
});

afterEach(() => vi.unstubAllGlobals());

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const results = () => within(screen.getByRole("region", { name: "Results" }));
const panel = () => within(screen.getByRole("region", { name: "Selection" }));
const EMPTY = { issues: [], ports: {}, untrusted: [] };

/** ventas -> filter -> "one", and ventas -> "two". */
function workflow(execution = {}): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { id: "f", kind: "operation", label: "Filter", config: { operation: "filter_rows", kwargs: { where: "a > 1" } } },
    { id: "one", kind: "output", config: { name: "one" } },
    { id: "two", kind: "output", config: { name: "two" } },
  ];
  const wire = (from: string, to: string) => ({
    id: `${from}-${to}`, from: { node: from, port: from === "f" ? "result" : "dataset" }, to: { node: to, port: "input" },
  });
  document.definition.edges = [wire("s", "f"), wire("f", "one"), wire("s", "two")];
  document.presentation = { positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, one: { x: 0, y: 320 }, two: { x: 260, y: 320 } } };
  document.execution = { mode: "manual", ...execution };
  return document;
}

async function open(execution = {}) {
  const document = workflow(execution);
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("f")).not.toBeNull());
  const saved = () => api.workflows.documents.wf_a;
  const rule = (id = "f") => saved().definition.nodes.find((item) => item.id === id)!.on_error;
  return { api, saved, rule, user: userEvent.setup() };
}

describe("the rule of a node", () => {
  it("is kept without what says nothing, and its connection goes with it", () => {
    const on = (document: WorkflowDocument, change: ErrorRule) => applyGraphEdit(document, { type: "onError", node: "f", change });
    const start = workflow();
    expect(on(start, { retries: 0, safe_to_repeat: false })).toBe(start);
    const tried = on(start, { retries: 2, wait_seconds: 5 });
    expect(tried.definition.nodes[1].on_error).toEqual({ retries: 2, wait_seconds: 5 });
    expect(on(tried, { retries: 0 }).definition.nodes[1]).toEqual(start.definition.nodes[1]);
    const other = applyGraphEdit(on(start, { fallback: "connection" }), {
      type: "connect", id: "e", source: "s", sourcePort: "dataset", target: "f", targetPort: "fallback", ordered: false,
    });
    expect(portsOf(other, other.definition.nodes[1], EMPTY, WORKFLOW_CATALOG).inputs.map((port) => port.name)).toEqual(["input", "fallback"]);
    expect(toFlow(other, EMPTY, WORKFLOW_CATALOG).edges.filter((edge) => edge.style).map((edge) => edge.id)).toEqual(["e"]);
    expect(on(other, { fallback: "input" }).definition.edges).toHaveLength(3);
  });

  it("says how many times it is tried again, within the limits", async () => {
    const { rule } = await open();
    fireEvent.click(node("f"));
    const field = await panel().findByRole("spinbutton", { name: "Times to try again" });
    expect(panel().queryByRole("spinbutton", { name: /^Seconds/ })).toBeNull();
    fireEvent.change(field, { target: { value: "99" } });
    fireEvent.blur(field);
    await waitFor(() => expect(rule()).toEqual({ retries: 10 }));
    expect(field).toHaveValue(10);
    const wait = panel().getByRole("spinbutton", { name: "Seconds to wait before each" });
    expect(wait).toHaveValue(1);
    fireEvent.change(wait, { target: { value: "2.5" } });
    fireEvent.blur(wait);
    await waitFor(() => expect(rule()).toEqual({ retries: 10, wait_seconds: 2.5 }));
    expect(panel().queryByRole("checkbox", { name: "My own code can run more than once" })).toBeNull();
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    await waitFor(() => expect(rule()).toBeUndefined());
  });

  it("asks whether a source, whose steps may have your own code, can be repeated", async () => {
    const { rule, user } = await open();
    fireEvent.click(node("s"));
    const field = await panel().findByRole("spinbutton", { name: "Times to try again" });
    fireEvent.change(field, { target: { value: "2" } });
    fireEvent.blur(field);
    await user.click(await panel().findByRole("checkbox", { name: "My own code can run more than once" }));
    await waitFor(() => expect(rule("s")).toEqual({ retries: 2, safe_to_repeat: true }));
    const choices = within(panel().getByRole("combobox", { name: "What is used instead" })).getAllByRole("option");
    expect(choices.map((item) => item.textContent)).toEqual(["Nothing: it stays as failed", "The result of another node"]);
  });

  it("uses the result of another node, chosen in the panel", async () => {
    const { saved, user } = await open();
    fireEvent.click(node("f"));
    await user.selectOptions(await panel().findByRole("combobox", { name: "What is used instead" }), "connection");
    await user.selectOptions(await panel().findByRole("combobox", { name: "Result used if it fails" }), "ventas");
    await waitFor(() => expect(saved().definition.edges.map((edge) => edge.to.port)).toContain("fallback"));
    expect(node("f")).toHaveTextContent("if it fails");
    await user.selectOptions(panel().getByRole("combobox", { name: "What is used instead" }), "stop");
    await waitFor(() => expect(saved().definition.edges).toHaveLength(3));
  });
});

describe("a run where something fails", () => {
  it("goes on with the other branches, and saves them only when it is confirmed", async () => {
    const { api, saved, user } = await open();
    api.workflows.failing = { f: "no column" };
    await user.click(screen.getByRole("button", { name: "Run a part, and when it runs" }));
    expect(await screen.findByRole("menuitemradio", { name: /^Stop everything/ })).toBeChecked();
    await user.click(screen.getByRole("menuitemradio", { name: /^Go on with the other branches/ }));
    await waitFor(() => expect(saved().execution).toEqual({ mode: "manual", error_policy: "fail_branch" }));
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("two")).toHaveTextContent("Done · 250 rows"));
    expect(node("f")).toHaveTextContent("Failed");
    expect(node("one")).toHaveTextContent("Blocked");
    await user.click(results().getByRole("tab", { name: "Logs" }));
    expect(results().getByText(/Done in part/)).toBeInTheDocument();
    await user.click(results().getByRole("button", { name: "Save results…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Save results" }));
    expect(dialog.queryByLabelText("Format of one")).toBeNull();
    await waitFor(() => expect(api.calls.some((call) => call.url.includes("/fs"))).toBe(true));
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(dialog.getByRole("checkbox", { name: "Save these results anyway" }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled());
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.workflows.published).toHaveLength(1));
  });

  it("never hides that an alternative was used", async () => {
    const { api, user } = await open();
    api.workflows.failing = { f: "no column" };
    fireEvent.click(node("f"));
    await user.selectOptions(await panel().findByRole("combobox", { name: "What is used instead" }), "input");
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("f")).toHaveTextContent("Failed: alternative used · 250 rows"));
    expect(node("one")).toHaveTextContent("Done");
    await user.click(results().getByRole("tab", { name: "Logs" }));
    expect(results().getByText("It failed 1 time: no column")).toBeInTheDocument();
    expect(results().getByText("“ventas” is used in its place.")).toBeInTheDocument();
  });

  it("shows the node that waits to try again", () => {
    const document = workflow();
    const states = nodeStates(document, new Set(["s", "f"]), {}, { full: { s: "retrying", f: "queued" }, preview: null });
    expect([states.s.state, states.f.state]).toEqual(["retrying", "queued"]);
  });
});

describe("the history", () => {
  it("lists the complete runs, with what they wrote, and can be deleted", async () => {
    const { api, user } = await open();
    await user.click(results().getByRole("tab", { name: "History" }));
    expect(await results().findByText(/^No complete run yet/)).toBeInTheDocument();
    api.workflows.failing = { f: "no column" };
    await user.click(screen.getByRole("button", { name: "Run" }));
    const table = within(await results().findByRole("table"));
    expect(table.getByText("“Filter” failed: no column")).toBeInTheDocument();
    expect(table.getByText("ventas.csv (2 KB)")).toBeInTheDocument();
    api.workflows.failing = {};
    await user.click(await screen.findByRole("button", { name: "Run" }));
    await waitFor(() => expect(table.getAllByRole("row")).toHaveLength(3));
    expect(table.getAllByRole("row")[1]).toHaveTextContent("EverythingDone");
    await user.click(results().getByRole("button", { name: "Delete the history" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Delete the history of runs" }));
    await user.click(dialog.getByRole("button", { name: "Delete the history" }));
    expect(await results().findByText(/^No complete run yet/)).toBeInTheDocument();
    expect(node("one")).toHaveTextContent("Done"); // the results stay
  });
});
