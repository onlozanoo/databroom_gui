/** Notes, comments, groups, copying and undoing on the canvas. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
  useWorkflowStore.setState({ open: {}, drafts: {}, stepping: {}, clip: null });
});

afterEach(() => vi.unstubAllGlobals());

/** ventas -> filter -> output. */
function chain(): WorkflowDocument {
  const flow = emptyWorkflow("wf_a", "Monthly");
  flow.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } },
    { id: "f", kind: "operation", config: { operation: "filter_rows", kwargs: {} } },
    { id: "o", kind: "output", config: { name: "result" } },
  ];
  flow.definition.edges = [
    { id: "sf", from: { node: "s", port: "dataset" }, to: { node: "f", port: "input" } },
    { id: "fo", from: { node: "f", port: "result" }, to: { node: "o", port: "input" } },
  ];
  flow.presentation = { positions: { s: { x: 0, y: 0 }, f: { x: 0, y: 140 }, o: { x: 0, y: 400 } } };
  return flow;
}

/** The chain with its first two steps in a group. */
function grouped(): WorkflowDocument {
  const flow = chain();
  flow.presentation!.groups = [
    { id: "g", label: "Load", color: "blue", position: { x: -40, y: -40 }, size: { width: 320, height: 280 }, nodes: ["s", "f"] },
  ];
  return flow;
}

function open(workflow: WorkflowDocument) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.workflows = [{ id: workflow.id, name: workflow.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project });
  api.workflows.documents[workflow.id] = workflow;
  renderAt("/m/pipeline-builder");
  return { api, user: userEvent.setup() };
}

const node = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const nodes = () => [...document.querySelectorAll<HTMLElement>(".react-flow__node")];
const select = (id: string) => fireEvent.click(node(id));
const panel = () => screen.getByRole("region", { name: "Selection" });
const palette = () => screen.getByRole("region", { name: "Nodes to add" });

/** A node from one of the menus at the top of the canvas. */
async function add(user: ReturnType<typeof userEvent.setup>, family: string, item: string) {
  await user.click(within(palette()).getByRole("button", { name: family }));
  await user.click(within(within(palette()).getByRole("group", { name: family })).getByRole("button", { name: item }));
}
const saved = (api: ReturnType<typeof installFakeApi>) => api.workflows.documents.wf_a;
const groups = (api: ReturnType<typeof installFakeApi>) => saved(api).presentation!.groups ?? [];
const notes = (api: ReturnType<typeof installFakeApi>) => saved(api).presentation!.annotations ?? [];
const writes = (api: ReturnType<typeof installFakeApi>) => api.calls.filter((call) => call.method === "PUT");
async function ready(count: number) {
  await waitFor(() => expect(nodes()).toHaveLength(count));
}
const focusCanvas = (id: string) => {
  select(id);
  node(id).focus(); // as a click in the browser does
};

describe("notes and comments", () => {
  it("adds a sticky note and a Markdown text and writes them in the panel", async () => {
    const { api, user } = open(chain());
    await ready(3);
    await add(user, "Document", "Sticky note");
    await ready(4);
    await user.type(await within(panel()).findByLabelText("Text of the note"), "Monthly file");
    expect(notes(api)[0].text).toBe(""); // written when the field is left: one change, not one a letter
    const before = writes(api).length;
    await user.selectOptions(within(panel()).getByLabelText("Color"), "Green");
    await waitFor(() => expect(notes(api)[0]).toMatchObject({ type: "note", text: "Monthly file", color: "green" }));
    expect(writes(api).length - before).toBe(2);

    await add(user, "Document", "Markdown text");
    await ready(5);
    await user.type(await within(panel()).findByLabelText("Text (Markdown)"), "# Sources");
    expect(within(panel()).getByRole("heading", { level: 2 })).toHaveTextContent("Markdown text");
    select("f"); // leaving the note keeps what was written
    await waitFor(() => expect(notes(api)[1]).toMatchObject({ type: "markdown", text: "# Sources" }));
    expect(await screen.findByRole("heading", { name: "Sources" })).toBeInTheDocument();
    expect(saved(api).definition).toEqual(chain().definition);
  });

  it("resizes a note from the panel", async () => {
    const flow = chain();
    flow.presentation!.annotations = [{ id: "n", type: "note", text: "x", position: { x: 400, y: 0 }, size: { width: 200, height: 100 } }];
    const { api, user } = open(flow);
    await ready(4);
    select("n");
    const width = await within(panel()).findByLabelText("Width");
    await user.clear(width);
    await user.type(width, "320{Enter}");
    await waitFor(() => expect(notes(api)[0].size).toEqual({ width: 320, height: 100 }));
  });

  it("comments a node", async () => {
    const { api, user } = open(chain());
    await ready(3);
    select("f");
    await user.type(await within(panel()).findByLabelText("Comment"), "Check the threshold");
    await user.tab();
    await waitFor(() => expect(notes(api)).toEqual([
      { id: expect.stringMatching(/^a_/), type: "comment", node: "f", text: "Check the threshold" },
    ]));
    expect(node("f")).toHaveAccessibleName("Filtrar observaciones, has a comment");
    expect(saved(api).definition).toEqual(chain().definition);
  });
});

describe("groups", () => {
  it("groups the selection, names it and takes a node out of it", async () => {
    const { api, user } = open(chain());
    await ready(3);
    select("s");
    await user.keyboard("{Control>}");
    select("f");
    await user.keyboard("{/Control}");
    await user.click(await within(panel()).findByRole("button", { name: "Group" }));
    await ready(4);
    expect(groups(api)[0]).toMatchObject({ label: "Group 1", nodes: ["s", "f"] });
    const label = await within(panel()).findByLabelText("Label");
    await user.clear(label);
    await user.type(label, "Load{Enter}");
    await waitFor(() => expect(groups(api)[0].label).toBe("Load"));
    expect(node(groups(api)[0].id)).toHaveAccessibleName("Group Load");
    select("f");
    await user.selectOptions(await within(panel()).findByLabelText("Group"), "No group");
    await waitFor(() => expect(groups(api)[0].nodes).toEqual(["s"]));
    expect(saved(api).definition).toEqual(chain().definition);
  });

  it("collapses a group, hiding its members and keeping what runs", async () => {
    const { api, user } = open(grouped());
    await ready(4);
    await user.click(screen.getByRole("button", { name: "Collapse Load" }));
    await waitFor(() => expect(groups(api)[0].collapsed).toBe(true));
    expect(screen.getByRole("button", { name: "Expand Load" })).toBeInTheDocument();
    expect(node("g")).toHaveTextContent("2 items");
    expect(saved(api).definition).toEqual(chain().definition);
    await user.click(screen.getByRole("button", { name: "Expand Load" }));
    await waitFor(() => expect(groups(api)[0].collapsed).toBe(false));
  });

  it("moves its members with it", async () => {
    const { api, user } = open(grouped());
    await ready(4);
    focusCanvas("g");
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(groups(api)[0].position!.x).toBeGreaterThan(-40));
    const moved = groups(api)[0].position!.x + 40;
    expect(saved(api).presentation!.positions).toMatchObject({ s: { x: moved, y: 0 }, f: { x: moved, y: 140 }, o: { x: 0, y: 400 } });
  });

  it("ungroups without removing anything that was in it", async () => {
    const { api, user } = open(grouped());
    await ready(4);
    focusCanvas("g");
    await user.keyboard("{Delete}");
    await ready(3);
    expect(groups(api)).toEqual([]);
    expect(saved(api).definition).toEqual(chain().definition);
  });
});

describe("copy, paste and duplicate", () => {
  it("copies and pastes with the keyboard, under new ids, each time further", async () => {
    const { api, user } = open(chain());
    await ready(3);
    focusCanvas("o");
    await user.keyboard("{Control>}c{/Control}{Control>}v{/Control}");
    await ready(4);
    await user.keyboard("{Control>}v{/Control}");
    await ready(5);
    const made = saved(api).definition.nodes.slice(3);
    expect(made.map((item) => item.config.name)).toEqual(["result_2", "result_3"]);
    expect(made.map((item) => saved(api).presentation!.positions![item.id])).toEqual([{ x: 40, y: 440 }, { x: 80, y: 480 }]);
    expect(within(panel()).getByRole("heading", { name: "result_3" })).toBeInTheDocument();
  });

  it("duplicates from the panel without touching what was copied", async () => {
    const { api, user } = open(chain());
    await ready(3);
    select("f");
    await user.click(await within(panel()).findByRole("button", { name: "Duplicate" }));
    await ready(4);
    expect(saved(api).definition.nodes[3].config).toEqual({ operation: "filter_rows", kwargs: {} });
    expect(useWorkflowStore.getState().clip).toBeNull();
  });

  it("does not take the keys of a text being written", async () => {
    const { api, user } = open(chain());
    await ready(3);
    select("f");
    await user.click(await within(panel()).findByLabelText("Comment"));
    await user.keyboard("{Control>}c{/Control}{Control>}v{/Control}{Control>}d{/Control}{Control>}z{/Control}");
    expect(useWorkflowStore.getState().clip).toBeNull();
    expect(nodes()).toHaveLength(3);
    expect(writes(api)).toHaveLength(0);
  });
});

describe("undo and redo", () => {
  it("undoes and redoes with the buttons and the keyboard", async () => {
    const { api, user } = open(chain());
    await ready(3);
    const undo = screen.getByRole("button", { name: "Undo" });
    const redo = screen.getByRole("button", { name: "Redo" });
    expect(undo).toBeDisabled();
    expect(redo).toBeDisabled();
    await add(user, "Document", "Sticky note");
    await ready(4);
    await waitFor(() => expect(undo).toBeEnabled());
    expect(undo).toHaveAttribute("title", "Undo (changes only how it is drawn)");
    await user.click(undo);
    await ready(3);
    await waitFor(() => expect(redo).toBeEnabled());
    await user.keyboard("{Control>}y{/Control}");
    await ready(4);
    await waitFor(() => expect(undo).toBeEnabled());
    await user.keyboard("{Control>}z{/Control}");
    await ready(3);
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    await ready(4);
    expect(notes(api)).toHaveLength(1);
  });

  it("takes every press of the keys, also before the one before is answered", async () => {
    const { user } = open(chain());
    await ready(3);
    await add(user, "Document", "Sticky note");
    await add(user, "Output", "Output");
    await ready(5);
    // a server that takes its time to answer
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (/\/(undo|redo)$/.test(String(input))) await new Promise((resolve) => setTimeout(resolve, 40));
      return answer(input, init);
    });
    await user.keyboard("{Control>}zz{/Control}");
    await ready(3);
    await user.keyboard("{Control>}yy{/Control}");
    await ready(5);
  });

  it("says why a step back was refused", async () => {
    const { api, user } = open(chain());
    await ready(3);
    await add(user, "Output", "Output");
    await ready(4);
    await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled());
    api.workflows.refuse = "revision_conflict";
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed since it was opened");
    expect(nodes()).toHaveLength(4);
  });

  it("speaks Spanish", async () => {
    await i18n.changeLanguage("es");
    const { user } = open(grouped());
    expect(await screen.findByRole("button", { name: "Colapsar Load" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deshacer" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Documentación" }));
    expect(screen.getByRole("button", { name: "Nota adhesiva" })).toBeInTheDocument();
  });
});
