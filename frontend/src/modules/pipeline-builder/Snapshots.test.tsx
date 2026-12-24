import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RunRequest } from "../../api/workflowRuns";
import type { SnapshotState, WorkflowDocument, WorkflowGraph } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow, fakeSnapshot } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { formatMoment } from "../../ui/format";
import { idleNodes, runnableNodes, useResults } from "./execution";
import { applyGraphEdit, toFlow } from "./graphAdapter";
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
const section = () => within(panel().getByRole("group", { name: "Snapshot" }));
const shown = (select: HTMLElement) => (select as HTMLSelectElement).selectedOptions[0].textContent;

/** ventas -> filter -> sort -> output. */
function workflow(execution = {}): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { id: "f", kind: "operation", label: "Filter", config: { operation: "filter_rows", kwargs: { where: "a > 1" } } },
    { id: "t", kind: "operation", label: "Sort", config: { operation: "sort_rows", kwargs: { by: ["a"] } } },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  document.definition.edges = [
    { id: "s-f", from: { node: "s", port: "dataset" }, to: { node: "f", port: "input" } },
    { id: "f-t", from: { node: "f", port: "result" }, to: { node: "t", port: "input" } },
    { id: "t-o", from: { node: "t", port: "result" }, to: { node: "o", port: "input" } },
  ];
  document.presentation = {
    positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, t: { x: 0, y: 280 }, o: { x: 0, y: 420 } },
  };
  document.execution = { mode: "manual", ...execution };
  return document;
}

const frozen = (document: WorkflowDocument, id: string, taken = 9) =>
  applyGraphEdit(document, { type: "snapshot", node: id, snapshot: fakeSnapshot(taken) });

async function open(
  document = workflow(), change: (project: ReturnType<typeof makeProjectWithDataset>) => void = () => {},
  states: Record<string, Partial<SnapshotState>> = {},
) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  change(project);
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.snapshots = states;
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("f")).not.toBeNull());
  const saved = () => api.workflows.documents.wf_a;
  const of = (id: string) => saved().definition.nodes.find((item) => item.id === id)!;
  const asked = () => api.calls.filter((call) => call.url.endsWith("/run")).map((call) => call.body as RunRequest);
  return { api, saved, of, asked, user: userEvent.setup() };
}

describe("freezing a node", () => {
  it("keeps what it gives, says so on the canvas and can be undone", async () => {
    const { api, of, user } = await open();
    fireEvent.click(node("f"));
    await user.click(await panel().findByRole("button", { name: "Freeze the result" }));
    await waitFor(() => expect(of("f").snapshot).toEqual(fakeSnapshot(1)));
    expect(api.calls.find((call) => call.url.endsWith("/nodes/f/snapshot"))?.body).toEqual({ revision: "r0", engine: "auto" });
    expect(of("f").config).toEqual(workflow().definition.nodes[1].config); // to go back to it
    expect(section().getByText(/1,250 rows × 3 columns/)).toBeInTheDocument();
    expect(await section().findByText(/^Up to date/)).toBeInTheDocument();
    expect(node("f")).toHaveTextContent("Snapshot");
    expect(node("f")).toHaveAccessibleName("Filter, gives a snapshot");

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect("snapshot" in of("f")).toBe(false));
    expect(node("f")).not.toHaveTextContent("Snapshot");
  });

  it("takes another one, and goes back to computing", async () => {
    const { of, user } = await open(frozen(workflow(), "f"));
    fireEvent.click(node("f"));
    await user.click(await panel().findByRole("button", { name: "Take it again" }));
    await waitFor(() => expect(of("f").snapshot).toEqual(fakeSnapshot(1)));
    await user.click(section().getByRole("button", { name: "Unfreeze" }));
    await waitFor(() => expect(of("f")).toEqual(workflow().definition.nodes[1]));
    expect(section().getByRole("button", { name: "Freeze the result" })).toBeEnabled();
  });

  it("says why it could not, with the name of the step", async () => {
    const { api, of, user } = await open();
    api.workflows.refuseSnapshot = { code: "workflow_execution_failed", message: "Node 'f' has no column 'a'" };
    fireEvent.click(node("t"));
    await user.click(await panel().findByRole("button", { name: "Freeze the result" }));
    expect(await screen.findByText("A node failed: Node 'Filter' has no column 'a'")).toBeInTheDocument();
    expect("snapshot" in of("t")).toBe(false);
    expect(section().getByRole("button", { name: "Freeze the result" })).toBeEnabled();
  });

  it("is not offered for an output, nor before the step is ready", async () => {
    const document = workflow();
    document.definition.edges = document.definition.edges.filter((edge) => edge.id !== "s-f");
    await open(document);
    fireEvent.click(node("o"));
    await waitFor(() => expect(panel().getByLabelText("Name of the result")).toBeInTheDocument());
    expect(panel().queryByRole("group", { name: "Snapshot" })).toBeNull();
    fireEvent.click(node("t"));
    expect(await panel().findByRole("button", { name: "Freeze the result" })).toBeDisabled();
    expect(section().getByText(/^To freeze its result, finish/)).toBeInTheDocument();
  });

  it.each([
    [{ outdated: true }, "Snapshot · outdated", /^Outdated: the step would give something else/],
    [{ missing: true }, "Snapshot · file missing", /^Its file is missing/],
    [{ outdated: null }, "Snapshot", /^Whether it is up to date cannot be told/],
  ])("tells how it stands: %o", async (state, mark, words) => {
    await open(frozen(workflow(), "f"), undefined, { f: state });
    fireEvent.click(node("f"));
    await waitFor(() => expect(panel().getByRole("group", { name: "Snapshot" })).toBeInTheDocument());
    expect(await section().findByText(words)).toBeInTheDocument();
    await waitFor(() => expect(node("f").querySelector("[data-mark]")).toHaveTextContent(mark));
  });
});

describe("a dataset that changes", () => {
  it("has what depends on it checked again", async () => {
    const { api, user } = await open(frozen(workflow(), "f"));
    await waitFor(() => expect(node("f").querySelector("[data-mark=kept]")).not.toBeNull());
    api.workflows.snapshots.f = { outdated: true };
    const asked = (url: RegExp) => api.calls.filter((call) => url.test(call.url)).length;
    const runs = asked(/\/runs$/);
    await user.click(screen.getByRole("button", { name: "Show the workspace panel" }));
    await user.click(await screen.findByRole("button", { name: "Remove “ventas” from the project" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Remove/ }));
    await waitFor(() => expect(node("f")).toHaveTextContent("Snapshot · outdated"));
    expect(asked(/\/runs$/)).toBeGreaterThan(runs);
  });
});

describe("what a frozen node leaves out", () => {
  const graph = (issues: WorkflowGraph["issues"] = []): WorkflowGraph => ({ issues, ports: {}, untrusted: [] });

  it("is what only feeds it", () => {
    const document = frozen(workflow(), "t");
    expect([...idleNodes(document)].sort()).toEqual(["f", "s"]);
    expect([...idleNodes(workflow())]).toEqual([]);
    document.definition.nodes.push({ id: "o2", kind: "output", config: { name: "filtered" } });
    document.definition.edges.push({ id: "f-o2", from: { node: "f", port: "result" }, to: { node: "o2", port: "input" } });
    expect([...idleNodes(document)]).toEqual([]); // something else uses them
  });

  it("does not pass on the problems of what is before it", () => {
    const issue = { code: "workflow_invalid_config", message: "", node_id: "f", edge_id: null };
    expect([...runnableNodes(workflow(), graph([issue]))]).toEqual(["s"]);
    expect([...runnableNodes(frozen(workflow(), "t"), graph([issue]))]).toEqual(["s", "t", "o"]);
  });

  it("runs by itself only what is used", async () => {
    const { asked } = await open(frozen(workflow({ mode: "reactive" }), "t"));
    await waitFor(() => expect(asked()).toHaveLength(1), { timeout: 4000 });
    expect(asked()[0]).toMatchObject({ mode: "full", scope: "all", automatic: true });
  });

  it("is drawn faded, as its connections are not used", () => {
    const catalog = { port_types: [], nodes: [] };
    const style = (document: WorkflowDocument, id: string) =>
      toFlow(document, graph(), catalog).edges.find((edge) => edge.id === id)?.style;
    expect(style(frozen(workflow(), "t"), "f-t")).toEqual({ opacity: 0.4 });
    expect(style(frozen(workflow(), "t"), "t-o")).toBeUndefined();
  });

  it("is told in the results", async () => {
    const { user } = await open(frozen(workflow(), "f"));
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("o")).toHaveTextContent("Done · 250 rows"));
    fireEvent.click(node("f"));
    await user.click(results().getByRole("tab", { name: "Logs" }));
    expect(results().getByText(/^It gave its snapshot of .*: nothing was computed\.$/)).toBeInTheDocument();
    expect(formatMoment(null, "en")).toBe("–");
  });
});

describe("a snapshot of the project", () => {
  it("becomes a source that gives it", async () => {
    const { saved, user } = await open(workflow(), (project) => {
      project.manifest.snapshots = [{
        id: "sn_1", alias: "clientes", name: "Clientes", path: "snapshots/c.parquet", sha256: "c", rows: 2, columns: 2, schema: [],
        origin: { dataset: null, name: null, state: null },
      }];
    });
    await user.click(screen.getByRole("button", { name: "Sources" }));
    await user.click(await screen.findByRole("button", { name: "Clientes (snapshot)" }));
    await waitFor(() => expect(saved().definition.nodes).toHaveLength(5));
    expect(saved().definition.nodes[4]).toMatchObject({
      kind: "source", config: { source: "Clientes" }, snapshot: fakeSnapshot(1),
    });
    // it needs no dataset of the project: nothing is said to be missing
    await waitFor(() => expect(section().getByRole("button", { name: "Unfreeze" })).toBeEnabled());
    expect(panel().queryByText(/has no dataset/)).toBeNull();
  });
});

describe("which data a source gives", () => {
  const steps = [
    { id: "st_1", enabled: true, function: "filter_rows", args: [], kwargs: { where: "a > 1" } },
    { id: "st_2", enabled: true, function: "sort_rows", args: [], kwargs: { by: ["a"] } },
  ];
  const withSteps = (project: ReturnType<typeof makeProjectWithDataset>) => {
    project.manifest.datasets[0].steps = steps;
  };

  it("is that of a step, the file or the last state", async () => {
    const { of, user } = await open(workflow(), withSteps);
    fireEvent.click(node("s"));
    const field = await panel().findByLabelText("Which data it gives");
    expect(shown(field)).toBe("The current data, after its 2 steps");
    await user.selectOptions(field, "After step 1: Filter observations");
    await waitFor(() => expect(of("s").config).toEqual({ source: "ventas", state: { step: "st_1" } }));
    expect(panel().getByText(/^The steps after it do not count/)).toBeInTheDocument();
    await user.selectOptions(field, "The file as it is, without the steps");
    await waitFor(() => expect(of("s").config).toEqual({ source: "ventas", state: "original" }));
    await user.selectOptions(field, "The current data, after its 2 steps");
    await waitFor(() => expect(of("s").config).toEqual({ source: "ventas" }));
  });

  it("is a problem when the step is gone", async () => {
    const document = workflow();
    document.definition.nodes[0].config.state = { step: "st_9" };
    await open(document, withSteps);
    fireEvent.click(node("s"));
    expect(shown(await panel().findByLabelText("Which data it gives"))).toBe("After a step that is no longer there");
    expect(panel().getByText("Its dataset no longer has the step where this source stays.")).toBeInTheDocument();
    expect(node("s")).toHaveAccessibleName("ventas, has problems");
  });

  it("starts again with another dataset", () => {
    const document = frozen(workflow(), "s");
    document.definition.nodes[0].config.state = { step: "st_1" };
    const other = applyGraphEdit(document, { type: "source", node: "s", source: "Clientes" });
    expect(other.definition.nodes[0]).toEqual({ id: "s", kind: "source", config: { source: "Clientes" } });
    expect(applyGraphEdit(other, { type: "source", node: "s", source: "Clientes" })).toBe(other);
    document.definition.nodes[0].config.state = "original";
    const file = applyGraphEdit(document, { type: "source", node: "s", source: "Clientes" });
    expect(file.definition.nodes[0].config).toEqual({ source: "Clientes", state: "original" });
  });
});
