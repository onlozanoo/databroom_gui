import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useInspector } from "./inspectorSize";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  useWorkflowStore.setState({ open: {}, drafts: {} });
  useWorkspaceDialogs.setState({ defaultEngine: "auto" });
  useInspector.setState({ width: 260, collapsed: false });
});

afterEach(() => vi.unstubAllGlobals());

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const panel = () => within(screen.getByRole("region", { name: "Selection" }));
const engineField = () => panel().getByLabelText<HTMLSelectElement>("Engine");
const shown = (select: HTMLSelectElement) => select.selectedOptions[0].textContent;

/** ventas and clientes -> join -> output, with the join selected. */
async function open(engines: Record<string, "pandas" | "polars"> = {}) {
  const document: WorkflowDocument = emptyWorkflow("wf_a", "Monthly");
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
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.columns = { ventas: ["amount", "region"], clientes: ["region", "segment"] };
  api.workflows.engines = engines;
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("f")).not.toBeNull());
  fireEvent.click(node("f"));
  await screen.findByRole("region", { name: "Selection" });
  return { api, user: userEvent.setup() };
}

it("says where the engine of a step comes from and keeps the one chosen for it", async () => {
  const { api, user } = await open();
  expect(shown(engineField())).toBe("Inherit from Settings (Automatic)");
  expect(await panel().findByText("It works in pandas.")).toBeInTheDocument();

  await user.selectOptions(engineField(), "Polars");
  const config = () => api.workflows.documents.wf_a.definition.nodes[2].config;
  await waitFor(() => expect(config().engine).toBe("polars"));
  expect(config().kwargs).toEqual({ on: ["region"] });
  expect(await panel().findByText("It works in Polars.")).toBeInTheDocument();
  expect(panel().getByText(/^Converted from pandas to Polars: ventas, clientes\.$/)).toBeInTheDocument();

  await user.selectOptions(engineField(), "Inherit");
  await waitFor(() => expect("engine" in config()).toBe(false));
});

it("warns when the inputs come in different engines", async () => {
  await open({ clientes: "polars" });
  expect(await panel().findByText("Converted from Polars to pandas: clientes.")).toBeInTheDocument();
  fireEvent.click(node("c"));
  await waitFor(() => expect(shown(engineField())).toBe("Inherit from the dataset (Polars)"));
  fireEvent.click(node("o"));
  await waitFor(() => expect(panel().queryByLabelText("Engine")).toBeNull());
});

it("sets the engine of the workflow and of the project", async () => {
  const { api, user } = await open();
  await user.click(screen.getByRole("button", { name: "Engine: Automatic" }));
  let dialog = within(screen.getByRole("dialog", { name: "Engine of the workflow" }));
  expect(shown(dialog.getByLabelText("This workflow"))).toBe("Inherit from the project (Automatic)");

  await user.selectOptions(dialog.getByLabelText("This project"), "Polars");
  await waitFor(() => expect(shown(dialog.getByLabelText("This workflow"))).toBe("Inherit from the project (Polars)"));
  expect(api.calls.find((call) => call.method === "PATCH")?.body).toEqual({ engine: "polars" });
  await user.click(dialog.getByText("Close"));
  await waitFor(() => expect(shown(engineField())).toBe("Inherit from the project (Polars)"));

  await user.click(screen.getByRole("button", { name: "Engine: Polars" }));
  dialog = within(screen.getByRole("dialog", { name: "Engine of the workflow" }));
  await user.selectOptions(dialog.getByLabelText("This workflow"), "pandas");
  await waitFor(() => expect(api.workflows.documents.wf_a.execution?.engine).toBe("pandas"));
  await user.click(dialog.getByText("Close"));
  expect(screen.getByRole("button", { name: "Engine: pandas" })).toBeInTheDocument();
  await waitFor(() => expect(shown(engineField())).toBe("Inherit from the workflow (pandas)"));
});

it("uses the engine in Settings when nothing in the project sets one", async () => {
  useWorkspaceDialogs.setState({ defaultEngine: "polars" });
  const { api } = await open();
  expect(shown(engineField())).toBe("Inherit from Settings (Polars)");
  expect(screen.getByRole("button", { name: "Engine: Polars" })).toBeInTheDocument();
  await waitFor(() => expect(api.calls.some((call) => call.url.endsWith("/nodes/f/inputs?engine=polars"))).toBe(true));
});
