import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { DRAG_TYPE } from "./Canvas";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useWorkflowStore.setState({ open: {}, drafts: {} });
});

afterEach(() => vi.unstubAllGlobals());

/** The project "Ventas" with its dataset "ventas" and, when given, one workflow. */
function open(workflow?: WorkflowDocument) {
  const project = makeProjectWithDataset("Ventas");
  if (workflow) {
    project.manifest.workflows = [{ id: workflow.id, name: workflow.name, path: "workflows/w.json", updated_at: "x" }];
  }
  const api = installFakeApi({ project });
  if (workflow) api.workflows.documents[workflow.id] = workflow;
  renderAt("/m/pipeline-builder");
  return { api, user: userEvent.setup() };
}

/** ventas -> filter -> output. */
function chain(): WorkflowDocument {
  const flow = emptyWorkflow("wf_a", "Monthly");
  flow.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { id: "f", kind: "operation", config: { operation: "filter_rows", kwargs: { where: "amount > 1" } } },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  flow.definition.edges = [
    { id: "sf", from: { node: "s", port: "dataset" }, to: { node: "f", port: "input" } },
    { id: "fo", from: { node: "f", port: "result" }, to: { node: "o", port: "input" } },
  ];
  flow.presentation = { positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, o: { x: 0, y: 280 } } };
  return flow;
}

const node = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
/** A click on a node. Not a simulated pointer: the drag library of the canvas cannot read one. */
const select = (id: string) => fireEvent.click(node(id));
const nodes = () => [...document.querySelectorAll<HTMLElement>(".react-flow__node")];
const panel = () => screen.getByRole("region", { name: "Selection" });
const palette = () => screen.getByRole("region", { name: "Nodes to add" });

/** A node from one of the menus at the top of the canvas. */
async function add(user: ReturnType<typeof userEvent.setup>, family: string, item: string) {
  await user.click(within(palette()).getByRole("button", { name: family }));
  await user.click(within(within(palette()).getByRole("group", { name: family })).getByRole("button", { name: item }));
}
const saved = (api: ReturnType<typeof installFakeApi>, id = "wf_a") => api.workflows.documents[id];
const changes = (api: ReturnType<typeof installFakeApi>) =>
  api.calls.filter((call) => call.method === "PUT" && call.url.startsWith("/api/workflows/"));

async function ready(count: number) {
  await waitFor(() => expect(nodes()).toHaveLength(count));
}

describe("Pipeline Builder", () => {
  it("creates the first workflow of the project", async () => {
    const { api, user } = open();
    await user.click(await screen.findByRole("button", { name: "New" }));
    await user.type(screen.getByLabelText("Name"), "Monthly{Enter}");
    expect(await screen.findByRole("combobox", { name: "Workflow" })).toHaveDisplayValue("Monthly");
    expect(Object.values(api.workflows.documents).map((item) => item.name)).toEqual(["Monthly"]);
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
  });

  it("draws the workflow of the project, node by node", async () => {
    open(chain());
    await ready(3);
    expect(node("s")).toHaveTextContent("ventas");
    expect(node("f")).toHaveTextContent("Filtrar observaciones"); // the title the fake server has
    expect(node("o")).toHaveTextContent("result");
    expect(screen.getByRole("button", { name: "No problems" })).toBeDisabled();
  });

  it("adds nodes with the keyboard and with a drop, and sends each change on the one before", async () => {
    const { api, user } = open(emptyWorkflow("wf_a", "Monthly"));
    const list = await screen.findByRole("region", { name: "Nodes to add" });
    within(list).getByRole("button", { name: "Sources" }).focus();
    await user.keyboard("{Enter}"); // opens the menu, on its first node
    await user.keyboard("{Enter}");
    await ready(1);
    await add(user, "Output", "Output");
    await ready(2);
    const data = { types: [DRAG_TYPE], getData: () => JSON.stringify({ kind: "operation", name: "filter_rows" }) };
    const canvas = document.querySelector(".react-flow")!.parentElement!;
    fireEvent.dragOver(canvas, { dataTransfer: data });
    // jsdom has no DragEvent: a mouse event carries where it is dropped
    fireEvent(canvas, Object.assign(new MouseEvent("drop", { bubbles: true, clientX: 40, clientY: 40 }), { dataTransfer: data }));
    await ready(3);
    await waitFor(() => expect(saved(api).definition.nodes.map((item) => [item.kind, item.config])).toEqual([
      ["source", { source: "ventas" }],
      ["output", { name: "result" }],
      ["operation", { operation: "filter_rows", kwargs: {} }],
    ]));
    const positions = Object.values(saved(api).presentation!.positions!);
    expect(new Set(positions.map((point) => `${point.x},${point.y}`)).size).toBe(3); // none on top of another
    expect(screen.getByRole("button", { name: /problem/ })).toBeEnabled();
  });

  it("finds a node to add by its name", async () => {
    const { user } = open(emptyWorkflow("wf_a", "Monthly"));
    const list = await screen.findByRole("region", { name: "Nodes to add" });
    await user.type(within(list).getByRole("searchbox"), "cruzar");
    const found = within(list).getByRole("group", { name: "Results" });
    expect(within(found).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cruzar conjuntos de datos"]);
    await user.type(within(list).getByRole("searchbox"), "zz");
    expect(list).toHaveTextContent("No node matches.");
  });

  it("connects and disconnects from the panel, the way without a pointer", async () => {
    const flow = chain();
    flow.definition.edges = [];
    const { api, user } = open(flow);
    await ready(3);
    select("f");
    const input = await within(panel()).findByLabelText("Input");
    await user.selectOptions(input, "ventas");
    await waitFor(() => expect(saved(api).definition.edges).toHaveLength(1));
    expect(saved(api).definition.edges[0].from).toEqual({ node: "s", port: "dataset" });
    await user.selectOptions(within(panel()).getByLabelText("Input"), "Not connected");
    await waitFor(() => expect(saved(api).definition.edges).toHaveLength(0));
  });

  it("refuses a connection that would close a cycle, and says why with the names on screen", async () => {
    const flow = chain();
    flow.definition.nodes.push({ id: "g", kind: "operation", config: { operation: "sort_rows", kwargs: {} } });
    flow.definition.edges.push({ id: "fg", from: { node: "f", port: "result" }, to: { node: "g", port: "input" } });
    const { api, user } = open(flow);
    await ready(4);
    select("f");
    await user.selectOptions(await within(panel()).findByLabelText("Input"), "Ordenar observaciones");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("cycle");
    expect(alert).not.toHaveTextContent("'f'");
    expect(changes(api)).toHaveLength(0);
    expect(saved(api).definition.edges.map((edge) => edge.id)).toEqual(["sf", "fo", "fg"]); // the old one stays
  });

  it("removes what is selected, with the Delete key or the panel", async () => {
    const { api, user } = open(chain());
    await ready(3);
    select("f");
    await user.click(await within(panel()).findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(saved(api).definition.nodes.map((item) => item.id)).toEqual(["s", "o"]));
    expect(saved(api).definition.edges).toEqual([]);
    select("o");
    node("o").focus(); // as a click in the browser does
    await user.keyboard("{Delete}");
    await waitFor(() => expect(saved(api).definition.nodes.map((item) => item.id)).toEqual(["s"]));
  });

  it("does not remove anything with Delete pressed outside the canvas", async () => {
    const { api, user } = open(chain());
    await ready(3);
    select("f");
    screen.getByRole("button", { name: "Export…" }).focus();
    await user.keyboard("{Delete}{Backspace}");
    within(palette()).getByRole("searchbox").focus();
    await user.keyboard("{Delete}{Backspace}");
    expect(nodes()).toHaveLength(3);
    expect(changes(api)).toHaveLength(0);
  });

  it("selects several nodes and removes them together", async () => {
    const { api, user } = open(chain());
    await ready(3);
    select("s");
    await user.keyboard("{Control>}");
    select("o");
    await user.keyboard("{/Control}");
    expect(await within(panel()).findByRole("heading", { name: "2 selected" })).toBeInTheDocument();
    await user.click(within(panel()).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(saved(api).definition.nodes.map((item) => item.id)).toEqual(["f"]));
  });

  it("moves a node with the arrows: its place changes and what runs does not", async () => {
    const { api, user } = open(chain());
    await ready(3);
    select("f");
    node("f").focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(saved(api).presentation!.positions!.f.x).toBeGreaterThan(0));
    expect(saved(api).definition).toEqual(chain().definition);
  });

  it("zooms with the buttons and keeps the viewport in the document", async () => {
    const { api, user } = open(chain());
    await ready(3);
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(saved(api).presentation!.viewport!.zoom).toBeGreaterThan(0));
    expect(screen.getByRole("button", { name: "Center on the selection" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Fit the whole graph" })).toBeEnabled();
    expect(screen.getByRole("img", { name: "Map of the graph" })).toBeInTheDocument();
  });

  it("brings what was added into view, moving the canvas only when it is needed and as little as it takes", async () => {
    const flow = chain();
    flow.presentation!.viewport = { x: 30, y: 30, zoom: 1 };
    const { api, user } = open(flow);
    await ready(3);
    // jsdom lays nothing out: the canvas is given a size, and its nodes are 200 x 60
    const canvas = document.querySelector(".react-flow")!.parentElement!;
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
    const viewport = () => saved(api).presentation!.viewport;
    select("f");
    await add(user, "Output", "Output"); // under the selected one, beside the one already there: at 260, 280
    await ready(4);
    expect(viewport()).toEqual({ x: 30, y: 30, zoom: 1 });

    await add(user, "Output", "Output"); // 140 under it, at 260, 420: its end at 480 + 30 is out of the 500
    await waitFor(() => expect(viewport()).toEqual({ x: 30, y: 500 - 24 - 480, zoom: 1 }));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await ready(4); // looking at it was not a change to undo
  });

  it("starts the panel from its top for another node, and leaves it where it is for the same one", async () => {
    const { user } = open(chain());
    await ready(3);
    select("f");
    panel().scrollTop = 120;
    await user.type(within(panel()).getByRole("textbox", { name: "Label" }), "Valid{Tab}");
    await waitFor(() => expect(node("f")).toHaveTextContent("Valid"));
    expect(panel().scrollTop).toBe(120);
    select("o");
    await waitFor(() => expect(within(panel()).getByRole("heading", { level: 2 })).toHaveTextContent("result"));
    expect(panel().scrollTop).toBe(0);
  });

  it("keeps a change the project refuses on screen, to try again or discard", async () => {
    const { api, user } = open(chain());
    await ready(3);
    api.workflows.refuse = "revision_conflict";
    await add(user, "Output", "Output");
    expect(await screen.findByRole("alert")).toHaveTextContent("The last change is not in the project");
    expect(nodes()).toHaveLength(4);
    api.workflows.refuse = null;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(saved(api).definition.nodes).toHaveLength(4));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    api.workflows.refuse = "revision_conflict";
    await add(user, "Output", "Output");
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await ready(4);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("changes the order of the inputs of a concatenation", async () => {
    const flow = chain();
    flow.definition.nodes = [
      { id: "a", kind: "source", config: { source: "ventas" } },
      { id: "b", kind: "source", config: { source: "gone" } },
      { id: "c", kind: "combine", config: { operation: "concat", kwargs: {} } },
    ];
    flow.definition.edges = [
      { id: "ac", from: { node: "a", port: "dataset" }, to: { node: "c", port: "inputs" }, order: 0 },
      { id: "bc", from: { node: "b", port: "dataset" }, to: { node: "c", port: "inputs" }, order: 1 },
    ];
    const { api, user } = open(flow);
    await ready(3);
    expect(node("b")).toHaveAccessibleName("gone, has problems"); // its dataset is not in the project
    select("c");
    await user.click(await within(panel()).findByRole("button", { name: "Move gone up" }));
    await waitFor(() => expect(saved(api).definition.edges.map((edge) => edge.order)).toEqual([1, 0]));
  });

  it("imports, exports and deletes workflows", async () => {
    const { api, user } = open(chain());
    api.workflows.files["C:\\Data\\limpieza.json"] = emptyWorkflow("wf_b", "Imported");
    await ready(3);
    await user.click(screen.getByRole("button", { name: "Import…" }));
    let dialog = await screen.findByRole("dialog", { name: "Import a workflow" });
    const path = within(dialog).getByRole("textbox");
    await waitFor(() => expect(path).not.toHaveValue(""));
    await user.clear(path);
    await user.type(path, "C:\\Data{Enter}");
    await user.dblClick(await within(dialog).findByRole("button", { name: /limpieza\.json/ }));
    dialog = await screen.findByRole("dialog", { name: "Import “Imported”" });
    await user.click(within(dialog).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Workflow" })).toHaveDisplayValue("Imported"));

    await user.click(screen.getByRole("button", { name: "Export…" }));
    dialog = await screen.findByRole("dialog", { name: "Export the workflow" });
    expect(dialog).toHaveTextContent("paths on this computer");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Export" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    expect(await within(dialog).findByRole("status")).toBeInTheDocument();
    expect(api.workflows.exported).toEqual(["C:\\Docs\\Databroom\\Imported.json"]);
    await user.click(within(dialog).getAllByRole("button", { name: "Close" }).at(-1)!);

    await user.click(screen.getByRole("button", { name: "Delete" }));
    dialog = await screen.findByRole("dialog", { name: "Delete the workflow" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Workflow" })).toHaveDisplayValue("Monthly"));
    expect(Object.keys(api.workflows.documents)).toEqual(["wf_a"]);
  });

  it("speaks Spanish", async () => {
    await i18n.changeLanguage("es");
    open(chain());
    expect(await screen.findByRole("button", { name: "Sin problemas" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Nodos para agregar" })).toBeInTheDocument();
  });
});
