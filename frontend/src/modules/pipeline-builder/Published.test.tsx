import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DatasetLink } from "../../api/published";
import type { WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { useHistoryView } from "../../workspace/historyView";
import { linkState } from "../../workspace/links";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useResults } from "./execution";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  useWorkflowStore.setState({ open: {}, drafts: {} });
  useWorkspaceDialogs.setState({ dialog: null });
  useHistoryView.setState({ view: null });
  useResults.setState({ height: 240, collapsed: false, sampleRows: 1000 });
});

afterEach(() => vi.unstubAllGlobals());

/** ventas -> filter -> output. */
function workflow(id = "wf_a", name = "Monthly", execution = {}): WorkflowDocument {
  const document = emptyWorkflow(id, name);
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { id: "f", kind: "operation", label: "Filter", config: { operation: "filter_rows", kwargs: { where: "a > 1" } } },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  document.definition.edges = [
    { id: "s-f", from: { node: "s", port: "dataset" }, to: { node: "f", port: "input" } },
    { id: "f-o", from: { node: "f", port: "result" }, to: { node: "o", port: "input" } },
  ];
  document.presentation = { positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, o: { x: 0, y: 280 } } };
  document.execution = { mode: "manual", ...execution };
  return document;
}

/** A project with ventas and two workflows; ``link``: with a dataset "clean" too, linked to the filter of the first. */
async function open(path = "/m/pipeline-builder", { link, documents = [workflow(), workflow("wf_b", "Yearly")] }: {
  link?: Partial<DatasetLink>; documents?: WorkflowDocument[];
} = {}) {
  const project = makeProjectWithDataset("Ventas");
  const { manifest } = project;
  manifest.settings = {};
  manifest.workflows = documents.map(({ id, name }) => ({ id, name, path: `workflows/${id}.json`, updated_at: "x" }));
  if (link) {
    manifest.sources.clean = {
      path: "datasets/published/clean_0123456789ab.parquet", storage: "copied", file_type: "parquet",
      published: { workflow: "wf_a", node: "f", published_at: "2026-12-23T10:01:00+00:00" },
    };
    manifest.datasets.push({ id: "ds_2", name: "clean", source: "clean", steps: [] });
    manifest.ui.active_dataset = "ds_2";
  }
  const api = installFakeApi({
    project, operations: NODE_OPERATIONS, previews: { ds_1: makePreview("ds_1"), ds_2: makePreview("ds_2") },
  });
  for (const document of documents) api.workflows.documents[document.id] = document;
  if (link) api.workflows.links = { ds_2: link };
  renderAt(path);
  const asked = (ending: string) => api.calls.filter((call) => call.method !== "GET" && call.url.endsWith(ending));
  return { api, asked, user: userEvent.setup() };
}

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const results = () => within(screen.getByRole("region", { name: "Results" }));
const panel = () => within(screen.getByRole("region", { name: "Selection" }));

async function runAll(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(node("f")).not.toBeNull());
  await user.click(screen.getByRole("button", { name: "Run" }));
  await waitFor(() => expect(node("o")).toHaveTextContent("Done"));
}
async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(results().getByRole("button", { name: "Save results…" }));
  return within(await screen.findByRole("dialog", { name: "Save results" }));
}

describe("results as datasets of the project", () => {
  it("are linked unless said otherwise, and are opened from there", async () => {
    const { api, asked, user } = await open();
    await runAll(user);
    const dialog = await openDialog(user);
    await user.click(dialog.getByRole("radio", { name: "Datasets of the project" }));
    const name = dialog.getByLabelText("Dataset name of result");
    await user.clear(name);
    expect(dialog.getByRole("button", { name: "Create datasets" })).toBeDisabled();
    await user.type(name, "clean");
    await user.click(dialog.getByRole("button", { name: "Create datasets" }));
    expect(await dialog.findByText("1 dataset added to the project:")).toBeInTheDocument();
    expect(asked("/datasets")[0].body).toEqual({ datasets: [{ node: "o", name: "clean", linked: true }], allow_partial: false });
    expect(dialog.getByText("clean · Linked")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Open in Data Cleaning: clean" }));
    expect(await screen.findByRole("grid")).toBeInTheDocument();
    expect(api.project?.manifest.ui.active_dataset).toBe(api.project?.manifest.datasets[1].id);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("the selected step can be one, and can be independent", async () => {
    const { asked, user } = await open();
    await runAll(user);
    fireEvent.click(node("f"));
    const dialog = await openDialog(user);
    expect(dialog.getAllByRole("checkbox")).toHaveLength(1); // a step is not written to a file
    await user.click(dialog.getByRole("radio", { name: "Datasets of the project" }));
    const step = dialog.getByRole("checkbox", { name: /^Filter \(selected step\)/ });
    expect(step).not.toBeChecked();
    await user.click(step);
    await user.click(dialog.getByRole("checkbox", { name: /^result/ }));
    await user.selectOptions(dialog.getByLabelText("Link of Filter"), "Independent");
    await user.click(dialog.getByRole("button", { name: "Create datasets" }));
    expect(await dialog.findByText("Filter · Independent")).toBeInTheDocument();
    expect(asked("/datasets")[0].body).toMatchObject({ datasets: [{ node: "f", name: "Filter", linked: false }] });
  });

  it("without results, the selected step is the one to save", async () => {
    const document = workflow();
    document.definition.nodes.pop();
    document.definition.edges.pop();
    const { user } = await open(undefined, { documents: [document] });
    await waitFor(() => expect(node("f")).not.toBeNull());
    fireEvent.click(node("f"));
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("f")).toHaveTextContent("Done"));
    const dialog = await openDialog(user);
    expect(dialog.getByRole("radio", { name: "Files" })).toBeDisabled();
    expect(dialog.getByRole("radio", { name: "Datasets of the project" })).toBeChecked();
    expect(dialog.getByRole("checkbox", { name: /^Filter/ })).toBeChecked();
  });

  it("says which would be made from itself, and makes none", async () => {
    const { api, user } = await open();
    api.workflows.refuseDatasets = {
      code: "project_cycle", status: 409, details: { node_id: "o", dataset: "clean", source: "ventas" },
    };
    await runAll(user);
    const dialog = await openDialog(user);
    await user.click(dialog.getByRole("radio", { name: "Datasets of the project" }));
    await user.click(dialog.getByRole("button", { name: "Create datasets" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("“clean” would be made from itself: “ventas” is a source");
    expect(api.project?.manifest.datasets).toHaveLength(1);
  });

  it("of a run with failed steps have to be accepted, and are in its record by name", async () => {
    const document = workflow("wf_a", "Monthly", { error_policy: "fail_branch" });
    document.definition.nodes.push({ id: "p", kind: "output", config: { name: "raw" } });
    document.definition.edges.push({ id: "s-p", from: { node: "s", port: "dataset" }, to: { node: "p", port: "input" } });
    document.presentation!.positions!.p = { x: 300, y: 280 };
    const { api, asked, user } = await open(undefined, { documents: [document] });
    api.workflows.failing = { f: "no" };
    await waitFor(() => expect(node("p")).not.toBeNull());
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("p")).toHaveTextContent("Done"));
    const dialog = await openDialog(user);
    await user.click(dialog.getByRole("radio", { name: "Datasets of the project" }));
    const create = dialog.getByRole("button", { name: "Create datasets" });
    expect(create).toBeDisabled();
    await user.click(dialog.getByRole("checkbox", { name: "Save these results anyway" }));
    await user.click(create);
    expect(await dialog.findByText("raw · Linked")).toBeInTheDocument();
    expect(asked("/datasets")[0].body).toMatchObject({ allow_partial: true });
    await user.click(dialog.getAllByRole("button", { name: "Close" }).at(-1)!);
    await user.click(results().getByRole("tab", { name: "History" }));
    expect(await results().findByText("Dataset raw")).toBeInTheDocument();
  });
});

describe("a dataset linked to a workflow", () => {
  const listed = async () => within(await screen.findByRole("region", { name: "Datasets" }));

  it("is listed as up to date, with nothing to do", async () => {
    await open("/m/data-cleaning", { link: {} });
    expect(await (await listed()).findByRole("button", { name: "clean (Linked to a workflow: up to date)" })).toBeInTheDocument();
    expect((await listed()).queryByRole("button", { name: /^Update/ })).not.toBeInTheDocument();
    expect((await listed()).getByRole("button", { name: "ventas" })).toBeInTheDocument();
  });

  it("says that it is outdated and is updated only when asked", async () => {
    const { api, asked, user } = await open("/m/data-cleaning", { link: { outdated: true, label: "Filter" } });
    expect(await (await listed()).findByRole("button", { name: "clean (Linked to a workflow: outdated)" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Linked to a workflow: outdated" }));
    const notice = within(await screen.findByRole("region", { name: "Result of a workflow" }));
    expect(notice.getByText(/^“Filter”, from the workflow “Monthly”, of Dec 23, 2026/)).toBeInTheDocument();
    expect(asked("/refresh")).toEqual([]);
    const read = () => api.calls.filter((call) => call.url.startsWith("/api/datasets/ds_2/preview")).length;
    const before = read();
    await user.click(notice.getByRole("button", { name: "Update from the workflow" }));
    await waitFor(() => expect(asked("/refresh")).toHaveLength(1));
    expect(await (await listed()).findByRole("button", { name: "clean (Linked to a workflow: up to date)" })).toBeInTheDocument();
    expect(read()).toBeGreaterThan(before); // its table is read again
  });

  it("is updated from the list, which says why it cannot", async () => {
    const { api, user } = await open("/m/data-cleaning", { link: { outdated: true } });
    api.workflows.refuseDatasets = { code: "publication_missing", status: 409, details: { missing: "node" } };
    await user.click(await (await listed()).findByRole("button", { name: "Update clean from its workflow" }));
    expect(await (await listed()).findByRole("alert")).toHaveTextContent("the step that made it, is not in the project any more");
  });

  it("is unlinked", async () => {
    const { api, asked, user } = await open("/m/data-cleaning", { link: { missing: "workflow", outdated: null } });
    await user.click(await screen.findByRole("button", { name: "Linked to a workflow: its workflow is not there" }));
    const notice = within(await screen.findByRole("region", { name: "Result of a workflow" }));
    expect(notice.queryByRole("button", { name: "Update from the workflow" })).not.toBeInTheDocument();
    expect(notice.queryByRole("button", { name: "Open the workflow" })).not.toBeInTheDocument();
    await user.click(notice.getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Result of a workflow" })).not.toBeInTheDocument());
    expect(asked("/ds_2/link")).toHaveLength(1);
    expect(api.project?.manifest.sources.clean.published).toBeUndefined();
    expect(await (await listed()).findByRole("button", { name: "clean" })).toBeInTheDocument();
  });

  it("opens its workflow at the node that makes it", async () => {
    const documents = [workflow("wf_b", "Yearly"), workflow()];
    const { user } = await open("/m/data-cleaning", { link: {}, documents });
    await user.click(await screen.findByRole("button", { name: "Linked to a workflow: up to date" }));
    await user.click(await screen.findByRole("button", { name: "Open the workflow" }));
    expect(await screen.findByRole("combobox", { name: "Workflow" })).toHaveValue("wf_a");
    expect(await screen.findByRole("region", { name: "Selection" })).toHaveTextContent("Filter");
    expect(panel().getByRole("group", { name: "Datasets linked to this node" })).toHaveTextContent("clean");
  });

  it("is removed saying what happens to its data", async () => {
    const { user } = await open("/m/data-cleaning", { link: {} });
    await user.click((await listed()).getByRole("button", { name: "Remove “clean” from the project" }));
    expect(await screen.findByText(/Its data is a file of the project, which deletes it by itself once nothing uses it/)).toBeInTheDocument();
  });
});

describe("the node that makes a dataset", () => {
  it("lists it with its state and updates it", async () => {
    const { asked, user } = await open(undefined, { link: { outdated: true } });
    await waitFor(() => expect(node("f")).not.toBeNull());
    fireEvent.click(node("o"));
    await screen.findByRole("region", { name: "Selection" });
    expect(panel().queryByRole("group", { name: "Datasets linked to this node" })).not.toBeInTheDocument();
    fireEvent.click(node("f"));
    const made = within(await panel().findByRole("group", { name: "Datasets linked to this node" }));
    expect(made.getByText(/^Outdated: the workflow would give other data now/)).toBeInTheDocument();
    await user.click(made.getByRole("button", { name: "Update clean from its workflow" }));
    expect(await made.findByText(/^Up to date/)).toBeInTheDocument();
    expect(asked("/ds_2/refresh")[0].body).toEqual({ engine: "auto" });
    await user.click(made.getByRole("button", { name: "Open in Data Cleaning: clean" }));
    expect(await screen.findByRole("grid")).toBeInTheDocument();
  });

  it("asks again how it stands when the workflow changes", async () => {
    const { api } = await open(undefined, { link: {} });
    await waitFor(() => expect(node("f")).not.toBeNull());
    const asked = () => api.calls.filter((call) => call.url === "/api/dataset-links").length;
    fireEvent.click(node("f"));
    await waitFor(() => expect(asked()).toBe(1));
    api.workflows.links = { ds_2: { outdated: true } };
    const label = await screen.findByLabelText("Label");
    fireEvent.change(label, { target: { value: "Big ones" } });
    fireEvent.blur(label);
    await waitFor(() => expect(asked()).toBe(2));
    expect(await panel().findByText(/^Outdated/)).toBeInTheDocument();
  });

  it("a source says how the dataset it reads stands, and updates it", async () => {
    const other = workflow("wf_b", "Yearly");
    other.definition.nodes[0].config = { source: "clean" };
    const { asked, user } = await open(undefined, { link: { outdated: true }, documents: [other, workflow()] });
    await waitFor(() => expect(node("s")).not.toBeNull());
    fireEvent.click(node("s"));
    const read = within(await panel().findByRole("group", { name: "Its dataset is the result of a workflow" }));
    await user.click(read.getByRole("button", { name: "Update clean from its workflow" }));
    expect(await read.findByText(/^Up to date/)).toBeInTheDocument();
    expect(asked("/ds_2/refresh")).toHaveLength(1);
  });

  it("says that it is made from itself, with the names of both", async () => {
    const { api, user } = await open(undefined, { link: { cycle: true, outdated: null } });
    await waitFor(() => expect(node("f")).not.toBeNull());
    api.workflows.issues = [{
      code: "project_cycle", message: "x", node_id: "f", edge_id: null, details: { node_id: "f", dataset: "clean", source: "clean" },
    }];
    fireEvent.click(node("f"));
    const label = await screen.findByLabelText("Label");
    fireEvent.change(label, { target: { value: "Big ones" } });
    fireEvent.blur(label);
    await user.click(await screen.findByRole("button", { name: "1 problem" }));
    expect(screen.getByRole("list", { name: "Problems of the workflow" })).toHaveTextContent("The dataset “clean” would be made from itself");
    await waitFor(() => expect(node("f")).toHaveTextContent("Not configured"));
  });
});

it("the state of a link is the first thing to solve", () => {
  const link: DatasetLink = { workflow: "w", node: "n", label: null, outdated: true, missing: null, before: ["x"], cycle: false };
  expect(linkState(link)).toBe("outdated");
  expect(linkState({ ...link, outdated: false })).toBe("before");
  expect(linkState({ ...link, outdated: false, before: [] })).toBe("current");
  expect(linkState({ ...link, outdated: null, before: [] })).toBe("unknown");
  expect(linkState({ ...link, cycle: true })).toBe("cycle");
  expect(linkState({ ...link, cycle: true, missing: "node" })).toBe("missing_node");
});
