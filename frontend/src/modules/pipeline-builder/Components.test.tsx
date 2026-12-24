import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { projectKey } from "../../api/projects";
import type { NodeComponent, StepChange, WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { source } from "../../test/fakeOwn";
import { emptyWorkflow, type FakeVersion } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { componentMark } from "./CanvasNodes";
import { copyItems, pasteItems } from "./clipboard";
import { applyGraphEdit } from "./graphAdapter";
import { useResults } from "./execution";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  useWorkflowStore.setState({ open: {}, drafts: {}, clip: null });
  useResults.setState({ height: 240, collapsed: false, sampleRows: 1000 });
});

afterEach(() => vi.unstubAllGlobals());

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const panel = () => within(screen.getByRole("region", { name: "Selection" }));
const section = () => within(panel().getByRole("group", { name: "Version" }));
const mode = () => section().getByRole("combobox", { name: "Version" });
const dialog = () => within(screen.getByRole("dialog"));

const step = (where: string) => ({ function: "filter_rows", kwargs: { where } });
const pipeline = (...steps: ReturnType<typeof step>[]) => ({ pipeline: { version: 2, steps } });
const version = (digest: string, day: number, extra: Partial<FakeVersion> = {}): FakeVersion => ({
  digest, saved_at: `2026-12-${day}T10:00:00Z`, config: pipeline(step(`a > ${day}`)), ...extra,
});
const NONE = { added: [], removed: [], changed: [] };
const different = (changes: object = {}) =>
  ({ changes: { same: false, steps: [], datasets: NONE, fields: NONE, inputs: NONE, code: null, ...changes } });

/** ventas -> clean, made from the pipeline pl_1 -> output. */
function workflow(component?: Partial<NodeComponent>): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    {
      id: "c", kind: "subpipeline", label: "Clean", config: pipeline(step("a > 20")),
      ...(component ? { component: { id: "pl_1", mode: "pinned" as const, digest: "bbbbbbbbbb", name: "Cleaning", ...component } } : {}),
    },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  document.definition.edges = [
    { id: "s-c", from: { node: "s", port: "dataset" }, to: { node: "c", port: "input" } },
    { id: "c-o", from: { node: "c", port: "result" }, to: { node: "o", port: "input" } },
  ];
  document.presentation = { positions: { s: { x: 0, y: 0 }, c: { x: 0, y: 140 }, o: { x: 0, y: 280 } } };
  document.execution = { mode: "manual" };
  return document;
}

async function open(
  component: Partial<NodeComponent> | null = {}, versions = [version("bbbbbbbbbb", 20), version("aaaaaaaaaa", 10)],
  gone = false, prepare: (api: ReturnType<typeof installFakeApi>) => void = () => {},
) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.pipelines = [{ id: "pl_1", name: "Cleaning", path: "pipelines/c.json", updated_at: "1" }];
  const document = workflow(component ?? undefined);
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.components = { pl_1: { name: "Cleaning", versions, gone } };
  prepare(api);
  const { client } = renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("c")).not.toBeNull());
  fireEvent.click(node("c"));
  await panel().findByRole("group", { name: "Version" });
  const of = (id: string) => api.workflows.documents.wf_a.definition.nodes.find((item) => item.id === id)!;
  const puts = () => api.calls.filter((call) => call.method === "PUT");
  return { api, of, puts, client, user: userEvent.setup() };
}

describe("a pinned node", () => {
  it("says it is at the latest version, and nothing on the canvas", async () => {
    await open();
    expect(mode()).toHaveDisplayValue("Pinned version");
    expect(section().getByText(/^It is the latest one, of Dec 20, 2026/)).toBeInTheDocument();
    expect(node("c")).toHaveAccessibleName("Clean");
  });

  it("says there is another version, shows what changes and uses it when asked, which can be undone", async () => {
    const steps: StepChange[] = [
      { change: "changed", before: step("a > 20"), after: step("a > 22"), before_at: 0, after_at: 0 },
      { change: "added", before: null, after: { function: "sort_rows", kwargs: { by: ["a"] } }, before_at: null, after_at: 1 },
    ];
    const { of, puts, user } = await open({}, [
      version("cccccccccc", 22, { change: { ...different({ steps, datasets: { ...NONE, added: ["rates"] } }), dropped: ["percent"] } }),
      version("bbbbbbbbbb", 20),
    ]);
    expect(section().getByText(/^There is another version, of Dec 22, 2026/)).toBeInTheDocument();
    expect(node("c")).toHaveTextContent("Another version available");
    expect(node("c")).toHaveAccessibleName("Clean, Another version available");

    await user.click(section().getByRole("button", { name: "Versions…" }));
    const latest = await dialog().findByRole("radio", { name: /Dec 22, 2026.*latest/ });
    expect(latest).toBeChecked();
    expect(dialog().getByRole("radio", { name: /Dec 20, 2026.*the one of this step/ })).not.toBeChecked();
    const changes = within(await dialog().findByRole("region", { name: "What changes" }));
    expect(changes.getByText("It carries new data: rates.")).toBeInTheDocument();
    expect(changes.getByText(/^Changed · 1\. Filter/)).toBeInTheDocument();
    expect(changes.getByText("a > 20")).toBeInTheDocument();
    expect(changes.getByText("a > 22")).toBeInTheDocument();
    expect(changes.getByText(/^Added · 2\. .*sort/i)).toBeInTheDocument();
    expect(changes.getByText(/values of these fields are lost.*percent/)).toBeInTheDocument();
    expect(puts()).toHaveLength(0); // looking changes nothing

    await user.click(dialog().getByRole("button", { name: "Use this version" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(of("c").component).toMatchObject({ mode: "pinned", digest: "cccccccccc" }));
    expect(of("c").config).toEqual(pipeline(step("a > 22")));
    expect(of("c").label).toBe("Clean");
    await waitFor(() => expect(node("c")).toHaveAccessibleName("Clean"));

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(of("c").component?.digest).toBe("bbbbbbbbbb"));
    expect(of("c").config).toEqual(pipeline(step("a > 20")));
  });

  it("says which problems the step would have, and does not hide its connections", async () => {
    const issue = { code: "workflow_missing_input", message: "Node 'c': its input 'rates' is not connected", node_id: "c", edge_id: null };
    const { of, user } = await open({}, [
      version("cccccccccc", 22, { change: { ...different({ inputs: { added: ["rates"], removed: [] } }), issues: [issue] } }),
      version("bbbbbbbbbb", 20),
    ]);
    await user.click(section().getByRole("button", { name: "Versions…" }));
    expect(await dialog().findByText("It asks for new inputs: rates.")).toBeInTheDocument();
    expect(dialog().getByText("With this version the step would have problems to fix:")).toBeInTheDocument();
    await user.click(dialog().getByRole("button", { name: "Use this version" }));
    await waitFor(() => expect(of("c").component?.digest).toBe("cccccccccc"));
    expect(document.querySelectorAll(".react-flow__edge")).toHaveLength(2);
  });

  it("does not offer its own version, and says when it is only in the step", async () => {
    const { user } = await open({ digest: "zzzzzzzzzz" });
    await user.click(section().getByRole("button", { name: "Versions…" }));
    await user.click(await dialog().findByRole("radio", { name: /Kept only in this step.*the one of this step/ }));
    expect(await dialog().findByText("Nothing: it does the same.")).toBeInTheDocument();
    expect(dialog().getByRole("button", { name: "Use this version" })).toBeDisabled();
  });

  it("works without the original, and cannot follow what is not there", async () => {
    await open({}, [version("bbbbbbbbbb", 20)], true);
    expect(section().getByText("The original is no longer in the project. This step works without it.")).toBeInTheDocument();
    expect(within(mode()).getByRole("option", { name: "Always the latest" })).toBeDisabled();
    expect(node("c")).toHaveAccessibleName("Clean");
  });

  it("becomes a copy of its own at once", async () => {
    const { of, user } = await open();
    await user.selectOptions(mode(), "A copy of its own");
    await waitFor(() => expect(of("c")).not.toHaveProperty("component"));
    expect(of("c").config).toEqual(pipeline(step("a > 20")));
    expect(section().getByText(/only in this step/)).toBeInTheDocument();
    expect(section().queryByRole("combobox")).not.toBeInTheDocument();
  });
});

describe("a live node", () => {
  it("is asked for at once when the step is at the latest version, and shown on the canvas", async () => {
    const { of, user } = await open();
    await user.selectOptions(mode(), "Always the latest");
    await waitFor(() => expect(of("c").component).toMatchObject({ mode: "live", digest: "bbbbbbbbbb" }));
    await waitFor(() => expect(node("c")).toHaveAccessibleName("Clean, Always the latest"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows first what changes when the latest version is another one", async () => {
    const code = [" def f(df):", "-    return df", "+    return df.head()"];
    const { of, user } = await open({}, [version("cccccccccc", 22, { change: different({ code }) }), version("bbbbbbbbbb", 20)]);
    await user.selectOptions(mode(), "Always the latest");
    const text = await dialog().findByRole("region", { name: "Code of both versions" });
    expect(text).toHaveTextContent("+ return df.head()");
    expect(dialog().queryByRole("radio")).not.toBeInTheDocument();
    expect(of("c").component?.mode).toBe("pinned");
    await user.click(dialog().getByRole("button", { name: "Follow the latest" }));
    await waitFor(() => expect(of("c").component).toMatchObject({ mode: "live", digest: "cccccccccc" }));
  });

  it("runs what is saved later, says so until it is reviewed, and marks its results as old", async () => {
    const { api, of, client, user } = await open({ mode: "live" });
    await user.click(screen.getByRole("button", { name: "Run" }));
    const results = within(screen.getByRole("region", { name: "Results" }));
    await waitFor(() => expect(api.calls.some((call) => call.url.endsWith("/run"))).toBe(true));
    await results.findAllByText(/250/);
    // the pipeline is saved again, anywhere in the app
    api.workflows.components.pl_1.versions.unshift(version("cccccccccc", 22, { change: different() }));
    api.project!.manifest.pipelines = [{ ...api.project!.manifest.pipelines[0], updated_at: "2" }];
    client.setQueryData(projectKey, structuredClone(api.project));
    expect(await section().findByText(/^It changed since you reviewed it: it runs the version of Dec 22, 2026/)).toBeInTheDocument();
    // the canvas is drawn after the panel
    await waitFor(() => expect(node("c")).toHaveAccessibleName("Clean, Always the latest · changed"));
    await waitFor(() => expect(node("c")).toHaveTextContent("Old · 250 rows"));
    expect(node("o")).toHaveTextContent("Old · 250 rows");
    expect(node("s")).toHaveTextContent("Done · 250 rows"); // it does not depend on it
    expect(panel().getByText("a > 22")).toBeInTheDocument(); // what it runs now
    expect(panel().getByText("Those of the latest version, which change with it.")).toBeInTheDocument();

    await user.click(section().getByRole("button", { name: "Versions…" }));
    expect(await dialog().findByText("Only texts, such as its title or its help.")).toBeInTheDocument();
    await user.click(dialog().getByRole("button", { name: "Mark as reviewed" }));
    await waitFor(() => expect(of("c").component).toMatchObject({ mode: "live", digest: "cccccccccc" }));
    await waitFor(() => expect(node("c")).toHaveAccessibleName(/^Clean, Always the latest(?! · changed)/));
  });

  it("can be pinned at an earlier version", async () => {
    const { of, user } = await open({ mode: "live" });
    await user.click(section().getByRole("button", { name: "Versions…" }));
    await user.click(await dialog().findByRole("radio", { name: /Dec 10, 2026/ }));
    await user.click(await dialog().findByRole("button", { name: "Pin this version" }));
    await waitFor(() => expect(of("c").component).toMatchObject({ mode: "pinned", digest: "aaaaaaaaaa" }));
    expect(of("c").config).toEqual(pipeline(step("a > 10")));
  });

  it("offers the versions there are when what it follows is gone", async () => {
    const { of, user } = await open({ mode: "live" }, [version("aaaaaaaaaa", 10)], true);
    expect(section().getByText(/no longer in the project, so the step cannot run/)).toBeInTheDocument();
    expect(node("c")).toHaveAccessibleName("Clean, Always the latest · missing");
    await user.selectOptions(mode(), "Pinned version");
    expect(await dialog().findByRole("radio", { name: /Dec 10, 2026/ })).toBeChecked();
    await user.click(await dialog().findByRole("button", { name: "Pin this version" }));
    await waitFor(() => expect(of("c").component).toMatchObject({ mode: "pinned", digest: "aaaaaaaaaa" }));
  });

  it("says when a version cannot be compared or is not there", async () => {
    const { api, user } = await open({ mode: "live", digest: "gone" }, [version("bbbbbbbbbb", 20, { change: { changes: null } })]);
    await user.click(section().getByRole("button", { name: "Versions…" }));
    expect(await dialog().findByText(/is not kept, so the differences cannot be shown/)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    delete api.workflows.components.pl_1;
    await user.click(section().getByRole("button", { name: "Versions…" }));
    expect(await dialog().findByRole("alert")).toHaveTextContent("The project does not have what this step was made from");
  });

  it("stays at its version in an exported file, and its runs say which one they used", async () => {
    const { user } = await open({ mode: "live" });
    await user.click(screen.getByRole("button", { name: "Run" }));
    const results = within(screen.getByRole("region", { name: "Results" }));
    await results.findAllByText(/250/);
    await user.click(results.getByRole("tab", { name: "History" }));
    expect(await results.findByText("“Clean” used the latest version of “Cleaning”: bbbbbbbb.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Export…" }));
    await user.click(await dialog().findByRole("button", { name: "Export" }));
    expect(await dialog().findByText(/These stay at the version they have now: Cleaning\./)).toBeInTheDocument();
  });
});

describe("an operation of the library", () => {
  it("is copied to the project, which the step is pinned to", async () => {
    const { api, of, user } = await open(null, [], false, (fake) => {
      fake.own.library = { discount: source("discount", { title: "Apply a discount" }) };
    });
    const bar = within(screen.getByRole("region", { name: "Nodes to add" }));
    await user.click(bar.getByRole("button", { name: "My operations" }));
    await user.click(await bar.findByRole("button", { name: "Apply a discount" }));
    await waitFor(() => expect(api.workflows.documents.wf_a.definition.nodes).toHaveLength(4));
    expect(Object.keys(api.own.project)).toEqual(["discount"]);
    expect(api.workflows.documents.wf_a.definition.nodes[3].component).toMatchObject({ id: "op_discount", mode: "pinned" });
    expect(of("c")).not.toHaveProperty("component");
    expect(within(screen.getByRole("banner")).getByRole("status")).toHaveTextContent("Unsaved"); // a new operation
  });
});

describe("the document", () => {
  const document = workflow({ mode: "live" });

  it("keeps what a node was made from when it is copied", () => {
    const pasted = pasteItems(emptyWorkflow("wf_b", "Other"), copyItems(document, ["c"])!, { x: 0, y: 0 });
    expect(pasted.document.definition.nodes[0].component).toEqual(document.definition.nodes[1].component);
  });

  it("does not change when the version is the one it has", () => {
    const { component, config } = document.definition.nodes[1];
    expect(applyGraphEdit(document, { type: "component", node: "c", component: { ...component! }, config: { ...config } })).toBe(document);
  });

  it("marks only what is worth looking at", () => {
    const [, live] = document.definition.nodes;
    const state = (status: "current" | "changed" | "missing" | "unreadable") => ({ name: "x", status, digest: null, saved_at: null });
    const pinned = { ...live, component: { ...live.component!, mode: "pinned" as const } };
    expect(componentMark(document.definition.nodes[0], undefined)).toBeNull();
    expect((["current", "changed", "missing", "unreadable"] as const).map((status) => [
      componentMark(live, state(status)), componentMark(pinned, state(status)),
    ])).toEqual([["live", null], ["liveChanged", "pinnedChanged"], ["liveMissing", null], ["liveMissing", null]]);
  });
});
