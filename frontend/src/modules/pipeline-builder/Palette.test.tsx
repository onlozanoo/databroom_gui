import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import "../../test/flow";
import { renderAt } from "../../test/render";
import { DRAG_TYPE } from "./Canvas";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useWorkflowStore.setState({ open: {}, drafts: {} });
});

afterEach(() => vi.unstubAllGlobals());

async function open() {
  const project = makeProjectWithDataset("Ventas");
  const flow = emptyWorkflow("wf_a", "Monthly");
  project.manifest.workflows = [{ id: flow.id, name: flow.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project });
  api.workflows.documents[flow.id] = flow;
  renderAt("/m/pipeline-builder");
  await screen.findByRole("region", { name: "Nodes to add" });
  return { api, user: userEvent.setup() };
}

const bar = () => screen.getByRole("region", { name: "Nodes to add" });
const menu = (name: string) => within(bar()).getByRole("button", { name });
const opened = (name: string) => within(bar()).queryByRole("group", { name });
const nodes = () => document.querySelectorAll(".react-flow__node");

describe("the menus of nodes at the top of the canvas", () => {
  it("offers each family in its own panel, one open at a time", async () => {
    const { user } = await open();
    for (const name of ["Sources", "Transform", "Combine", "Output", "Document"]) {
      expect(menu(name)).toHaveAttribute("aria-expanded", "false");
    }
    expect(within(bar()).queryByRole("button", { name: "ventas" })).not.toBeInTheDocument();

    await user.click(menu("Sources"));
    expect(menu("Sources")).toHaveAttribute("aria-expanded", "true");
    expect(within(opened("Sources")!).getByRole("button", { name: "ventas" })).toHaveFocus();
    expect(opened("Sources")).toHaveTextContent("A workflow starts from them.");

    await user.click(menu("Document"));
    expect(opened("Sources")).not.toBeInTheDocument();
    expect(within(opened("Document")!).getByRole("button", { name: "Sticky note" })).toBeInTheDocument();
  });

  it("closes with Escape, with a click outside and when a node is added", async () => {
    const { user } = await open();
    await user.click(menu("Output"));
    await user.keyboard("{Escape}");
    expect(opened("Output")).not.toBeInTheDocument();
    expect(menu("Output")).toHaveFocus();

    await user.click(menu("Output"));
    await user.click(screen.getByRole("heading", { name: "Pipeline Builder" }));
    expect(opened("Output")).not.toBeInTheDocument();

    await user.click(menu("Output"));
    await user.click(within(opened("Output")!).getByRole("button", { name: "Output" }));
    expect(opened("Output")).not.toBeInTheDocument();
    await waitFor(() => expect(nodes()).toHaveLength(1));
  });

  it("explains a family when the pointer or the keyboard is on it", async () => {
    const { user } = await open();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    await user.hover(menu("Combine"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("join and concatenate");
    expect(menu("Combine")).toHaveAccessibleDescription(/join and concatenate/);
    await user.unhover(menu("Combine"));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    menu("Transform").focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Data Cleaning");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    await user.click(menu("Transform"));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument(); // the panel says it
  });

  it("searches every family at once", async () => {
    const { user } = await open();
    const search = within(bar()).getByRole("searchbox");
    await user.type(search, "ou");
    const found = opened("Results")!;
    expect(within(found).getByRole("button", { name: "Output" })).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "zzz");
    expect(opened("Results")).toHaveTextContent("No node matches.");
    await user.keyboard("{Escape}");
    expect(opened("Results")).not.toBeInTheDocument();
    expect(search).toHaveValue("");
  });

  it("lets a node be dragged to the canvas, and closes when the drag ends", async () => {
    const { user } = await open();
    await user.click(menu("Sources"));
    const item = within(opened("Sources")!).getByRole("button", { name: "ventas" });
    const carried: Record<string, string> = {};
    fireEvent.dragStart(item, { dataTransfer: { setData: (type: string, value: string) => (carried[type] = value) } });
    expect(JSON.parse(carried[DRAG_TYPE])).toEqual({ kind: "source", name: "ventas" });
    expect(item).toBeInTheDocument(); // the source of a drag must stay while it lasts
    fireEvent.dragEnd(item);
    expect(opened("Sources")).not.toBeInTheDocument();
  });
});
