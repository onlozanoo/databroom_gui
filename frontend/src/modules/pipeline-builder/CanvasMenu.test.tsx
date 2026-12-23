import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import "../../test/flow";
import { renderAt } from "../../test/render";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useWorkflowStore.setState({ open: {}, drafts: {} });
});

afterEach(() => vi.unstubAllGlobals());

function flow(): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [{ id: "f", kind: "operation", config: { operation: "filter_rows", kwargs: {} } }];
  document.presentation = {
    positions: { f: { x: 0, y: 0 } },
    groups: [{ id: "g", label: "Frame", position: { x: 400, y: 300 }, size: { width: 360, height: 240 }, nodes: [] }],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  return document;
}

async function open() {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.workflows = [{ id: "wf_a", name: "Monthly", path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project });
  api.workflows.documents.wf_a = flow();
  renderAt("/m/pipeline-builder");
  const user = userEvent.setup();
  await waitFor(() => expect(node("f")).not.toBeNull());
  return { api, user };
}

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const pane = () => window.document.querySelector<HTMLElement>(".react-flow__pane")!;
const rightClick = (target: Element, x = 200, y = 120) => fireEvent.contextMenu(target, { clientX: x, clientY: y });
const item = (name: string) => screen.getByRole("menuitem", { name });
const saved = (api: ReturnType<typeof installFakeApi>) => api.workflows.documents.wf_a;
const added = (api: ReturnType<typeof installFakeApi>) => saved(api).definition.nodes.filter((found) => found.id !== "f");

describe("the context menu of the canvas", () => {
  it("offers the families of the palette and inserts where it was opened", async () => {
    const { api, user } = await open();
    rightClick(pane(), 200, 120);
    expect(screen.getByRole("menu", { name: "Insert here" })).toBeInTheDocument();
    for (const name of ["Sources", "Transform", "Combine", "Output", "Document"]) expect(item(name)).toBeInTheDocument();
    await user.click(item("Sources"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "ventas" })); // jsdom has no sizes for a pointer to cross
    await waitFor(() => expect(added(api)).toHaveLength(1));
    const [source] = added(api);
    expect([source.kind, source.config]).toEqual(["source", { source: "ventas" }]);
    expect(saved(api).presentation!.positions![source.id]).toEqual({ x: 200, y: 120 });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Selection" })).toBeInTheDocument(); // what was inserted is selected
  });

  it("inserts a step chosen with the keyboard, and an output directly", async () => {
    const { api, user } = await open();
    rightClick(pane());
    item("Transform").focus();
    await user.keyboard("{ArrowRight}");
    const step = await screen.findByRole("menuitem", { name: "Filtrar observaciones" });
    step.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(added(api).map((found) => found.config.operation)).toEqual(["filter_rows"]));
    rightClick(pane(), 600, 100);
    await user.click(item("Output"));
    await waitFor(() => expect(added(api).map((found) => found.kind)).toEqual(["operation", "output"]));
  });

  it("puts in the group what is inserted on its frame", async () => {
    const { api, user } = await open();
    rightClick(node("g").querySelector("[data-collapsed]")!, 450, 400);
    await user.click(item("Document"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sticky note" }));
    await waitFor(() => expect(saved(api).presentation!.annotations).toHaveLength(1));
    const [note] = saved(api).presentation!.annotations!;
    expect(saved(api).presentation!.groups![0].annotations).toEqual([note.id]);
  });

  it("leaves the browser's own menu on a node and on the controls", async () => {
    await open();
    expect(rightClick(node("f"))).toBe(true); // not prevented
    expect(rightClick(screen.getByRole("button", { name: "Zoom in" }))).toBe(true);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(rightClick(pane())).toBe(false);
  });

  it("closes with Escape, and nothing is added", async () => {
    const { api, user } = await open();
    rightClick(pane());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(added(api)).toEqual([]);
  });
});
