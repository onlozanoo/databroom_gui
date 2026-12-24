import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
import { useResults } from "./execution";
import { applyGraphEdit } from "./graphAdapter";
import { withLimit } from "./Resources";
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
const shown = (select: HTMLElement) => (select as HTMLSelectElement).selectedOptions[0].textContent;

/** ventas -> filter -> output. */
function workflow(execution = {}): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { id: "f", kind: "operation", label: "Filter", config: { operation: "filter_rows", kwargs: { where: "a > 1" } } },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  document.definition.edges = [
    { id: "s-f", from: { node: "s", port: "dataset" }, to: { node: "f", port: "input" } },
    { id: "f-o", from: { node: "f", port: "result" }, to: { node: "o", port: "input" } },
  ];
  document.presentation = { positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, o: { x: 0, y: 320 } } };
  document.execution = { mode: "manual", ...execution };
  return document;
}

async function open(execution = {}, lost: string[] = []) {
  const document = workflow(execution);
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.lost = lost;
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("f")).not.toBeNull());
  const saved = () => api.workflows.documents.wf_a;
  const asked = () => api.calls.filter((call) => call.url.endsWith("/run")).map((call) => call.body as RunRequest);
  return { api, saved, asked, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;

async function openLimits(user: User) {
  await user.click(screen.getByRole("button", { name: "Run a part, and when it runs" }));
  await user.click(await screen.findByRole("menuitem", { name: "Memory and steps at once…" }));
  return within(await screen.findByRole("dialog", { name: "Memory and steps at once" }));
}

describe("what a workflow may use", () => {
  it("keeps only the limits it sets, and the other settings", () => {
    const start = { mode: "manual", limits: { memory_mb: 100 } };
    expect(withLimit(start, "parallel", "4")).toEqual({ mode: "manual", limits: { memory_mb: 100, parallel: 4 } });
    expect(withLimit(start, "memory_mb", "")).toEqual({ mode: "manual" });
    expect(withLimit(undefined, "disk_mb", "0")).toEqual({ limits: { disk_mb: 0 } });
  });

  it("is set in its dialog, where an empty limit is the general one", async () => {
    const { saved, user } = await open();
    const dialog = await openLimits(user);
    const memory = dialog.getByLabelText<HTMLInputElement>("Memory (MB)");
    await waitFor(() => expect(memory.placeholder).toBe("512 (general)"));
    expect(memory.value).toBe("");

    await user.type(memory, "256{Enter}");
    await waitFor(() => expect(saved().execution).toEqual({ mode: "manual", limits: { memory_mb: 256 } }));
    await user.type(dialog.getByLabelText("Steps at once"), "99");
    await user.tab();
    await waitFor(() => expect(saved().execution?.limits).toEqual({ memory_mb: 256, parallel: 16 }));
    await user.clear(memory);
    await user.tab();
    await waitFor(() => expect(saved().execution?.limits).toEqual({ parallel: 16 }));

    await user.selectOptions(dialog.getByLabelText("Where the results are kept"), "Only in memory");
    await waitFor(() => expect(saved().execution?.cache_policy).toBe("memory"));
    expect(dialog.getByText(/^Never on disk\./)).toBeInTheDocument();
  });
});

describe("where the result of a node is kept", () => {
  it("is as in the workflow unless the node says it", async () => {
    const { saved, user } = await open({ cache_policy: "memory" });
    fireEvent.click(node("f"));
    const field = await panel().findByLabelText("Where its result is kept");
    expect(shown(field)).toBe("As in the workflow (Only in memory)");
    await user.selectOptions(field, "Not kept: always computed");
    await waitFor(() => expect(saved().definition.nodes[1].cache).toBe("off"));
    await user.selectOptions(field, "As in the workflow (Only in memory)");
    await waitFor(() => expect("cache" in saved().definition.nodes[1]).toBe(false));
    fireEvent.click(node("o"));
    await waitFor(() => expect(panel().queryByLabelText("Where its result is kept")).toBeNull());
  });

  it("changes nothing when it says the same", () => {
    const start = workflow();
    expect(applyGraphEdit(start, { type: "cache", node: "f", policy: undefined })).toBe(start);
    const kept = applyGraphEdit(start, { type: "cache", node: "f", policy: "disk" });
    expect(kept.definition.nodes[1].cache).toBe("disk");
    expect(applyGraphEdit(kept, { type: "cache", node: "f", policy: "disk" })).toBe(kept);
    expect(applyGraphEdit(kept, { type: "cache", node: "f", policy: undefined })).toEqual(start);
  });
});

describe("a result that is not kept any more", () => {
  it("says so and is computed again without losing the others", async () => {
    const { asked, user } = await open({}, ["f"]);
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("o")).toHaveTextContent("Done · 250 rows"));
    fireEvent.click(node("f"));
    expect(await results().findByText(/^This step gave 250 rows, which are not kept any more/)).toBeInTheDocument();
    await user.click(results().getByRole("tab", { name: "Logs" }));
    expect(results().getByText("Its rows are not kept any more.")).toBeInTheDocument();

    await user.click(results().getByRole("tab", { name: "Profile" }));
    await user.click(results().getByRole("button", { name: "Compute it again" }));
    await waitFor(() => expect(asked().at(-1)).toEqual(expect.objectContaining({
      mode: "full", scope: "selection", targets: ["o", "f"], automatic: false,
    })));
    expect(await results().findByText("Computed on all the data (250 rows).")).toBeInTheDocument();
    expect(results().getByRole("button", { name: "Save results…" })).toBeEnabled();
  });

  it("is also noticed when its rows left after the run", async () => {
    const { api, user } = await open();
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("o")).toHaveTextContent("Done · 250 rows"));
    api.workflows.gone = ["f"];
    fireEvent.click(node("f"));
    expect(await results().findByRole("button", { name: "Compute it again" })).toBeInTheDocument();
    expect(results().queryByRole("alert")).toBeNull();
  });
});
