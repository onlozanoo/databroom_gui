import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RunRequest } from "../../api/workflowRuns";
import type { WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { bestRun, nodeStates, runnableNodes, useResults } from "./execution";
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

/** ventas and clientes -> join -> output. */
function workflow(mode?: string): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { id: "c", kind: "source", config: { source: "clientes" } },
    { id: "f", kind: "combine", config: { operation: "join", kwargs: { on: ["region"] } } },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  const wire = (from: string, to: string, port: string) => ({
    id: `${from}-${to}`, from: { node: from, port: from === "f" ? "result" : "dataset" }, to: { node: to, port },
  });
  document.definition.edges = [wire("s", "f", "left"), wire("c", "f", "right"), wire("f", "o", "input")];
  document.presentation = {
    positions: { s: { x: 0, y: 0 }, c: { x: 260, y: 0 }, f: { x: 0, y: 140 }, o: { x: 0, y: 320 } },
  };
  if (mode) document.execution = { ...document.execution, mode };
  return document;
}

async function open(mode?: string) {
  const document = workflow(mode);
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("f")).not.toBeNull());
  await screen.findByRole("region", { name: "Results" });
  const asked = () => api.calls.filter((call) => call.url.endsWith("/run")).map((call) => call.body as RunRequest);
  return { api, asked, user: userEvent.setup() };
}
const quiet = (ms = 900) => act(() => new Promise((done) => setTimeout(done, ms)));
const runAll = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Run" }));
  await waitFor(() => expect(node("o")).toHaveTextContent("Done · 250 rows"));
};

describe("what runs by itself", () => {
  it("hybrid previews the selected node on a sample, and never runs everything", async () => {
    const { asked } = await open();
    await quiet();
    expect(asked()).toEqual([]); // nothing is selected
    fireEvent.click(node("f"));
    expect(await results().findByText("Approximate: first 1,000 rows")).toBeInTheDocument();
    expect(await results().findByText("run_1 f 0")).toBeInTheDocument();
    expect(node("f")).toHaveTextContent("Done · 2 rows (sample)");
    await quiet(1500);
    expect(asked()).toEqual([expect.objectContaining({ mode: "preview", scope: "until", targets: ["f"], automatic: true, sample_rows: 1000 })]);
  });

  it("manual waits to be asked", async () => {
    const { asked, user } = await open("manual");
    fireEvent.click(node("f"));
    await quiet();
    expect(asked()).toEqual([]);
    await user.click(results().getByRole("button", { name: "Preview it on a sample" }));
    expect(await results().findByText("run_1 f 0")).toBeInTheDocument();
    expect(asked()[0]).toMatchObject({ mode: "preview", automatic: false });
  });

  it("reactive also runs everything on all the data, and again after a change", async () => {
    const { api, asked } = await open("reactive");
    await waitFor(() => expect(node("o")).toHaveTextContent("Done · 250 rows"), { timeout: 4000 });
    expect(asked()).toEqual([expect.objectContaining({ mode: "full", scope: "all", automatic: true })]);
    fireEvent.click(node("o"));
    const name = await screen.findByLabelText("Name of the result");
    fireEvent.change(name, { target: { value: "totals" } });
    fireEvent.blur(name);
    await waitFor(() => expect(asked().filter((body) => body.mode === "full")).toHaveLength(2), { timeout: 4000 });
    await quiet(1500);
    expect(asked().filter((body) => body.mode === "full")).toHaveLength(2);
    expect(api.workflows.documents.wf_a.definition.nodes[3].config.name).toBe("totals");
  }, 15_000);

  it("does not try again what the server refused, and says why", async () => {
    const { api, asked } = await open("reactive");
    api.workflows.refuseRun = (body) => (body.automatic ? { code: "automatic_limit", details: { bytes: 300e6, limit: 200e6 } } : null);
    expect(await results().findByText(/It was not run by itself: its files take 286.1 MB/, {}, { timeout: 4000 })).toBeInTheDocument();
    await quiet(1500);
    expect(asked().filter((body) => body.mode === "full")).toHaveLength(1);
  });

  it("nothing starts with the panel of results closed", async () => {
    useResults.setState({ collapsed: true });
    const { asked } = await open();
    fireEvent.click(node("f"));
    await quiet();
    expect(asked()).toEqual([]);
  });

  it("a failed preview is not repeated until something changes", async () => {
    const { api, asked } = await open();
    api.workflows.failing = { f: "no column" };
    fireEvent.click(node("f"));
    expect(await results().findByRole("alert")).toHaveTextContent("no column");
    expect(node("f")).toHaveTextContent("Failed");
    await quiet();
    expect(asked()).toHaveLength(1);
    fireEvent.click(node("o"));
    expect(await results().findByText("It did not run: something before it failed.")).toBeInTheDocument();
  });
});

describe("answers that come late", () => {
  it("only the preview asked for last is shown", async () => {
    const { api, asked, user } = await open("manual");
    const waiting: (() => void)[] = [];
    api.workflows.holdRun = () => new Promise((done) => waiting.push(done));
    fireEvent.click(node("s"));
    await user.click(await results().findByRole("button", { name: "Preview it on a sample" }));
    await waitFor(() => expect(waiting).toHaveLength(1));
    fireEvent.click(node("f"));
    await user.click(screen.getByRole("button", { name: "Run a part, and when it runs" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Preview “/ }));
    await waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]();
    expect(await results().findByText("run_1 f 0")).toBeInTheDocument();
    expect(asked()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Cancel the preview" })).toBeNull();
  });

  it("a cancelled run leaves no result", async () => {
    const { api, user } = await open("manual");
    let answer = () => {};
    api.workflows.holdRun = () => new Promise((done) => (answer = done));
    api.workflows.refuseRun = () => ({ code: "task_cancelled" });
    await user.click(screen.getByRole("button", { name: "Run" }));
    await user.click(await screen.findByRole("button", { name: "Cancel the run" }));
    act(() => answer());
    await screen.findByRole("button", { name: "Run" });
    expect(node("o")).toHaveTextContent("Ready");
    expect(results().queryByRole("alert")).toBeNull();
  });
});

describe("asking for a run", () => {
  it("runs a part of the workflow and changes when it runs", async () => {
    const { api, asked, user } = await open("manual");
    fireEvent.click(node("f"));
    const pick = async (name: RegExp) => {
      await user.click(screen.getByRole("button", { name: "Run a part, and when it runs" }));
      await user.click(await screen.findByRole("menuitem", { name }));
    };
    await pick(/^Run up to “/);
    await waitFor(() => expect(asked()).toHaveLength(1));
    await screen.findByRole("button", { name: "Run" });
    expect(node("o")).toHaveTextContent("Ready");
    await pick(/and what comes after it/);
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(asked().map(({ mode, scope, targets }) => [mode, scope, targets])).toEqual([["full", "until", ["f"]], ["full", "branch", ["f"]]]);
    await user.click(screen.getByRole("button", { name: "Run a part, and when it runs" }));
    expect(await screen.findByRole("menuitemradio", { name: /^Manual/ })).toBeChecked();
    await user.click(screen.getByRole("menuitemradio", { name: /^Reactive/ }));
    await waitFor(() => expect(api.workflows.documents.wf_a.execution?.mode).toBe("reactive"));
  });

  it("shows the rows by pages, the columns, the figures and what each node did", async () => {
    const { user } = await open("manual");
    await runAll(user);
    fireEvent.click(node("f"));
    expect(await results().findByText("Complete")).toBeInTheDocument();
    expect(await results().findByText("run_1 f 0")).toBeInTheDocument();
    await user.click(results().getByRole("button", { name: "Next" }));
    expect(await results().findByText("run_1 f 100")).toBeInTheDocument();
    expect(results().getByText("Rows 101–200 of 250")).toBeInTheDocument();
    await user.click(results().getByRole("tab", { name: "Schema" }));
    expect(await results().findByRole("region", { name: "Column schema" })).toHaveTextContent("amount");
    await user.click(results().getByRole("tab", { name: "Profile" }));
    expect(await results().findByText("Computed on all the data (250 rows).")).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    expect(results().getByRole("tab", { name: "Code" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(results().getByRole("tab", { name: "Logs" })).toHaveFocus();
    expect(results().getByRole("region", { name: "What each node did" })).toHaveTextContent("result");
    await user.click(results().getByRole("button", { name: "ventas" }));
    expect(await screen.findByRole("region", { name: "Selection" })).toHaveTextContent("ventas");
  });

  it("a change marks as old only what depends on it", async () => {
    const { user } = await open("manual");
    await runAll(user);
    fireEvent.click(node("o"));
    const name = await screen.findByLabelText("Name of the result");
    fireEvent.change(name, { target: { value: "totals" } });
    fireEvent.blur(name);
    await waitFor(() => expect(node("o")).toHaveTextContent("Old"));
    expect(node("f")).toHaveTextContent("Done");
    expect(results().getByRole("button", { name: "Save results…" })).toBeDisabled();
  });

  it("saves the results and opens one in Data Cleaning", async () => {
    const { api, user } = await open("manual");
    expect(results().getByRole("button", { name: "Save results…" })).toBeDisabled();
    await runAll(user);
    await user.click(results().getByRole("button", { name: "Save results…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Save results" }));
    await user.selectOptions(dialog.getByLabelText("Format of result"), "parquet");
    await waitFor(() => expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled());
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText("1 file written:")).toBeInTheDocument();
    expect(api.workflows.published).toHaveLength(1);
    await user.click(dialog.getByRole("button", { name: "Open in Data Cleaning: result" }));
    await waitFor(() => expect(api.calls.find((call) => call.url === "/api/datasets/import")?.body).toMatchObject({
      path: api.workflows.published[0], copy: false, name: "result",
    }));
  });
});

describe("what each node is at", () => {
  const document = workflow();
  const issue = { code: "workflow_missing_input", message: "", node_id: null, edge_id: "c-f" };

  it("a problem stops the node and what comes after it", () => {
    const graph = { issues: [issue], ports: {}, untrusted: [] };
    expect([...runnableNodes(document, graph)]).toEqual(["s", "c"]);
    expect(nodeStates(document, runnableNodes(document, graph), {}, undefined)).toMatchObject({
      s: { state: "ready" }, f: { state: "unconfigured" }, o: { state: "unconfigured" },
    });
  });

  it("a current result is shown before an old one, and a complete one before a preview", () => {
    const run = (stale: boolean) => ({ nodes: [{ node_id: "s", status: "success", stale }] }) as never;
    expect(bestRun({ full: run(true), preview: run(false) }, "s")).toBe("preview");
    expect(bestRun({ full: run(false), preview: run(false) }, "s")).toBe("full");
    expect(bestRun({ full: run(true), preview: run(true) }, "s")).toBe("full");
    expect(bestRun({ full: run(false) }, "f")).toBeNull();
  });
});
