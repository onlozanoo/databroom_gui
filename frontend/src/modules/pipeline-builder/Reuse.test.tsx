import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MacroDefinition } from "../../api/types";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import { digest, source } from "../../test/fakeOwn";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { useInspector } from "./inspectorSize";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useWorkflowStore.setState({ open: {}, drafts: {} });
  useInspector.setState({ width: 260, collapsed: false });
});

afterEach(() => vi.unstubAllGlobals());

const CODE = source("discount", { title: "Apply a discount", params: "column: Column, percent: int = 10" });
const MACRO: MacroDefinition = {
  name: "tidy", title: "Tidy up", description: "", steps: [{ function: "select_columns", kwargs: { columns: ["a"] } }],
  fields: [{ name: "columns", label: "Columns to keep", targets: [{ step: 0, param: "columns" }] }],
};
const step = { id: "st1", function: "drop_columns", args: [], kwargs: { columns: ["amount"] }, enabled: true };

function chain(): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  const filter = (id: string): WorkflowNode => ({ id, kind: "operation", config: { operation: "filter_rows", kwargs: { where: `${id} > 1` } } });
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } }, filter("a"), filter("b"),
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  document.definition.edges = [["s", "a"], ["a", "b"], ["b", "o"]].map(([from, to]) => ({
    id: `${from}-${to}`, from: { node: from, port: from === "s" ? "dataset" : "result" }, to: { node: to, port: "input" },
  }));
  document.presentation = {
    positions: { s: { x: 0, y: 0 }, a: { x: 0, y: 140 }, b: { x: 0, y: 280 }, o: { x: 0, y: 420 } },
    groups: [{ id: "g", label: "Clean", nodes: ["a", "b"] }],
  };
  return document;
}

async function open(document = emptyWorkflow("wf_a", "Monthly")) {
  const project = makeProjectWithDataset("Ventas", [step]);
  project.manifest.pipelines = [{ id: "pl_1", name: "Monthly cleaning", path: "pipelines/m.json" }];
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.columns = { ventas: ["amount", "region"] };
  api.own.project = { discount: CODE };
  api.own.macros!.project.tidy = MACRO;
  renderAt("/m/pipeline-builder");
  await screen.findByRole("region", { name: "Nodes to add" });
  return { api, user: userEvent.setup() };
}

type Api = ReturnType<typeof installFakeApi>;
const nodes = (api: Api) => api.workflows.documents.wf_a.definition.nodes;
const bar = () => screen.getByRole("region", { name: "Nodes to add" });
const panel = () => screen.getByRole("region", { name: "Selection" });
async function insert(user: ReturnType<typeof userEvent.setup>, family: string, name: string) {
  await user.click(within(bar()).getByRole("button", { name: family }));
  await user.click(await within(bar()).findByRole("button", { name }));
}

describe("validations", () => {
  it("are nodes with the fields of their operation", async () => {
    const { api, user } = await open();
    await insert(user, "Validate", "Validate quality rules");
    await waitFor(() => expect(nodes(api)).toHaveLength(1));
    expect(nodes(api)[0]).toMatchObject({ kind: "validation", config: { operation: "validate", kwargs: {} } });
    expect(await within(panel()).findByRole("combobox", { name: /mode/ })).toBeInTheDocument();
    // its result is a port of the node, not a parameter
    expect(within(panel()).queryByRole("textbox", { name: /output/ })).not.toBeInTheDocument();
  });
});

describe("the user's own operations", () => {
  it("put the function in the node, at the version it has, with its fields", async () => {
    const { api, user } = await open();
    api.own.trusted.add(digest(CODE));
    await insert(user, "My operations", "Apply a discount");
    await waitFor(() => expect(nodes(api)).toHaveLength(1));
    expect(nodes(api)[0]).toMatchObject({
      kind: "custom", label: "Apply a discount",
      component: { id: "op_discount", mode: "pinned", digest: "discount-1", name: "Apply a discount" },
      config: { operation: "custom_function", kwargs: { name: "discount", source: CODE, params: {} } },
    });
    const field = await within(panel()).findByRole("spinbutton", { name: /percent/ }).catch(
      () => within(panel()).findByRole("textbox", { name: /percent/ }));
    await user.clear(field);
    await user.type(field, "25{Enter}");
    await waitFor(() => expect(nodes(api)[0].config.kwargs).toEqual({ name: "discount", source: CODE, params: { percent: 25 } }));
    expect(within(panel()).queryByRole("button", { name: /Review code/ })).not.toBeInTheDocument();
  });

  it("put the macro in the node", async () => {
    const { api, user } = await open();
    await insert(user, "My operations", "Tidy up");
    await waitFor(() => expect(nodes(api)).toHaveLength(1));
    expect(nodes(api)[0].config).toEqual({ operation: "macro", kwargs: { definition: MACRO, params: {} } });
    expect(await within(panel()).findByText("Columns to keep")).toBeInTheDocument();
  });

  it("say when their code has not been reviewed here, and stop saying it once it is", async () => {
    const { api, user } = await open();
    await insert(user, "My operations", "Apply a discount");
    expect(await within(panel()).findByText(/has not been reviewed on this computer/)).toBeInTheDocument();
    await user.click(within(panel()).getByRole("button", { name: /Review code/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("discount");
    expect(api.own.trusted.size).toBe(0);
    await user.click(within(dialog).getByRole("checkbox"));
    await user.click(within(dialog).getByRole("button", { name: i18n.t("own.reviewYes") }));
    await waitFor(() => expect(within(panel()).queryByText(/has not been reviewed/)).not.toBeInTheDocument());
    expect(api.own.trusted.has(digest(CODE))).toBe(true);
  });
});

describe("subpipelines", () => {
  const pipeline = { version: 2, steps: [{ function: "drop_columns", kwargs: { columns: ["amount"] }, comment: "not needed" }],
    datasets: { rates: { path: "snapshots/x.parquet", sha256: "x" } } };
  const component = { id: "pl_1", mode: "pinned" as const, digest: "aaa", name: "Monthly cleaning" };

  it("have a saved pipeline at the version it has, and show its steps and the data it carries", async () => {
    const { api, user } = await open();
    api.workflows.subpipelines["pipeline:pl_1"] = { label: "Monthly cleaning", pipeline, component, warnings: [] };
    await insert(user, "Subpipelines", "Monthly cleaning");
    await waitFor(() => expect(nodes(api)).toHaveLength(1));
    expect(nodes(api)[0]).toMatchObject({ kind: "subpipeline", label: "Monthly cleaning", config: { pipeline }, component });
    expect(within(panel()).getAllByRole("listitem")[0]).toHaveTextContent(/Drop columns.*not needed.*columns.*\["amount"\]/i);
    expect(panel()).toHaveTextContent("It carries a copy of this data: rates.");
  });

  it("copy the steps of a dataset, and say which only work with the same rows", async () => {
    const { api, user } = await open();
    api.workflows.subpipelines["dataset:ds_1"] = { label: "ventas", pipeline, warnings: [{ code: "edit_cells", count: 1 }] };
    await insert(user, "Subpipelines", "Steps of ventas");
    expect(await screen.findByRole("alert")).toHaveTextContent("1 step edits cells by position");
    expect(nodes(api)).toHaveLength(1);
    expect(nodes(api)[0]).not.toHaveProperty("component"); // a history has no versions
    expect(within(panel()).getByRole("group", { name: "Version" })).toHaveTextContent("A copy of its own");
  });

  it("say why one could not be made", async () => {
    const { api, user } = await open();
    await insert(user, "Subpipelines", "Monthly cleaning");
    expect(await screen.findByRole("alert")).toHaveTextContent("There are no steps to save or apply.");
    expect(nodes(api)).toHaveLength(0);
  });

  it("are made from a group in one change, which is undone at once", async () => {
    const { api, user } = await open(chain());
    const frame = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.react-flow__node[data-id="g"]');
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.click(frame);
    await user.click(await within(panel()).findByRole("button", { name: "Turn into a subpipeline" }));
    await waitFor(() => expect(nodes(api).map((node) => node.id)).toEqual(["s", "o", "n_sub"]));
    expect(nodes(api)[2]).toMatchObject({ kind: "subpipeline", label: "Clean" });
    expect(api.workflows.documents.wf_a.presentation!.groups).toEqual([]);
    expect(within(panel()).getAllByRole("listitem")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(nodes(api).map((node) => node.id)).toEqual(["s", "a", "b", "o"]));
    expect(api.workflows.documents.wf_a.presentation!.groups).toHaveLength(1);
  });

  it("are refused, changing nothing, when the group is not a chain of steps", async () => {
    const flow = chain();
    flow.presentation!.groups![0].nodes = ["s", "a"];
    const { api, user } = await open(flow);
    await waitFor(() => expect(document.querySelector('.react-flow__node[data-id="g"]')).not.toBeNull());
    fireEvent.click(document.querySelector('.react-flow__node[data-id="g"]')!);
    await user.click(await within(panel()).findByRole("button", { name: "Turn into a subpipeline" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only steps in a row");
    expect(api.calls.filter((call) => call.method === "PUT")).toHaveLength(0);
  });

  it("have a name of their own, which can be changed", async () => {
    const { api, user } = await open(chain());
    await waitFor(() => expect(document.querySelector('.react-flow__node[data-id="a"]')).not.toBeNull());
    fireEvent.click(document.querySelector('.react-flow__node[data-id="a"]')!);
    const label = await within(panel()).findByRole("textbox", { name: "Label" });
    await user.type(label, "Only big ones{Enter}");
    await waitFor(() => expect(nodes(api)[1].label).toBe("Only big ones"));
    expect(within(panel()).getByRole("heading")).toHaveTextContent("Only big ones");
    await user.clear(label);
    await user.type(label, "{Enter}");
    await waitFor(() => expect(nodes(api)[1]).not.toHaveProperty("label"));
  });
});
