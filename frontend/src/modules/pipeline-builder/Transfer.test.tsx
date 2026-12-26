import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ComingSource, ReceivedWorkflow } from "../../api/bundles";
import type { WorkflowDocument } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { nodeText, ownFile } from "./nodeText";
import { useWorkflowStore } from "./store";

const FILE = "C:\\Data\\sent.broomflow";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useWorkflowStore.setState({ open: {}, drafts: {} });
});

afterEach(() => vi.unstubAllGlobals());

const source = (config: Record<string, unknown>): WorkflowDocument => {
  const flow = emptyWorkflow("wf_a", "Monthly");
  flow.definition.nodes = [
    { id: "s", kind: "source", config }, { id: "o", kind: "output", config: { name: "result" } },
  ];
  flow.definition.edges = [{ id: "so", from: { node: "s", port: "dataset" }, to: { node: "o", port: "input" } }];
  return flow;
};

function open(workflow: WorkflowDocument = source({ source: "ventas" })) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.workflows = [{ id: workflow.id, name: workflow.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project });
  api.workflows.documents[workflow.id] = workflow;
  return { api, user: userEvent.setup() };
}

const sent = (api: ReturnType<typeof installFakeApi>, url: string) =>
  api.calls.filter((call) => call.method !== "GET" && call.url === `/api${url}`).map((call) => call.body as Record<string, unknown>);

describe("exporting a workflow", () => {
  async function dialogOf(user: ReturnType<typeof userEvent.setup>) {
    renderAt("/m/pipeline-builder");
    await user.click(await screen.findByRole("button", { name: "Export…" }));
    const dialog = await screen.findByRole("dialog", { name: "Export the workflow" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Export" })).toBeEnabled());
    return dialog;
  }

  it("puts in a bundle only what is ticked, and says what it needs", async () => {
    const { api, user } = open();
    const file = { role: "data", name: "ventas", path: "C:\\Data\\ventas.csv", file: "ventas.csv", needed: true } as const;
    api.workflows.bundles.contents = {
      files: [
        { ...file, bytes: 1536, refused: null },
        { ...file, name: "old", file: "old.pkl", bytes: 10, refused: "pickle" },
        { ...file, role: "snapshot", name: "Join", file: "f.parquet", bytes: 2048, refused: null },
      ],
      runs: 3,
    };
    api.workflows.bundles.requires = [{ kind: "snapshot", name: "Join", file: "snapshots/f.parquet" }];
    const dialog = await dialogOf(user);
    // alone, the options of a bundle are not there
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(dialog).toHaveTextContent("The data of its snapshots is written in a folder beside it.");
    await user.click(within(dialog).getByRole("radio", { name: /^Bundle/ }));
    const boxes = within(dialog).getAllByRole("checkbox");
    expect(boxes).toHaveLength(3);
    for (const box of boxes) expect(box).not.toBeChecked();
    expect(dialog).toHaveTextContent("a pickle file never goes");
    await user.click(within(dialog).getByRole("checkbox", { name: /^Data of its sources \(1 file, 1.5 KB\)/ }));
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent("Written (2 KB)");
    expect(dialog).toHaveTextContent("The snapshot of “Join”");
    expect(sent(api, "/workflows/wf_a/export")).toEqual([{
      folder: "C:\\Docs\\Databroom", name: "Monthly", overwrite: false, format: "bundle", data: true, snapshots: false, runs: false,
      follow: false, parameters: [],
    }]);
    expect(api.workflows.exported).toEqual(["C:\\Docs\\Databroom\\Monthly.broomflow"]);
  });

  it("does not write a value of this computer unless it is ticked", async () => {
    const { api, user } = open();
    api.workflows.bundles.contents = {
      inherited: [
        { id: "low", type: "integer", value: 10, level: "project" }, { id: "token", type: "string", value: "t0k3n", level: "global" },
      ],
      live: ["Clean"],
    };
    const dialog = await dialogOf(user);
    expect(within(dialog).getByRole("checkbox", { name: /^low = 10/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /^token = t0k3n/ })).not.toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: /^Keep following: Clean/ }));
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    await within(dialog).findByRole("status");
    expect(sent(api, "/workflows/wf_a/export")).toMatchObject([{ format: "json", parameters: ["low"], follow: true }]);
  });

  it("asks before it replaces a file, again when it would be another one", async () => {
    const { api, user } = open();
    api.workflows.exported = ["C:\\Docs\\Databroom\\Monthly.json", "C:\\Docs\\Databroom\\Monthly.broomflow"];
    const dialog = await dialogOf(user);
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("already exists");
    expect(within(dialog).getByRole("button", { name: "Replace" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: /^Bundle/ }));
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    await user.click(await within(dialog).findByRole("button", { name: "Replace" }));
    await within(dialog).findByRole("status");
    expect(sent(api, "/workflows/wf_a/export").map((body) => [body.format, body.overwrite])).toEqual([
      ["json", false], ["bundle", false], ["bundle", true]]);
  });
});

describe("importing a workflow", () => {
  const coming = (over: Partial<ComingSource>): ComingSource =>
    ({ node: "a", name: "a", file: null, path: null, status: "none", bytes: null, dataset: null, ...over });

  /** The second step, for a file that brings that. */
  async function received(brings: Partial<ReceivedWorkflow>) {
    const { api, user } = open();
    api.workflows.files[FILE] = emptyWorkflow("wf_b", "Theirs");
    api.workflows.bundles.received[FILE] = { format: "bundle", ...brings };
    api.folders["C:\\Data"] = {
      ...api.folders.default, path: "C:\\Data", entries: [],
      files: ["one.csv", "two.csv", "old.pkl"].map((name) => ({
        name, path: `C:\\Data\\${name}`, file_type: name.endsWith("pkl") ? "pickle" : "csv", size: 100,
      })),
    };
    renderAt("/m/pipeline-builder");
    await user.click(await screen.findByRole("button", { name: "Import…" }));
    const files = await screen.findByRole("dialog", { name: "Import a workflow" });
    await goTo(user, files, "C:\\Data");
    await user.click(await within(files).findByRole("button", { name: /sent\.broomflow/ }));
    await user.click(within(files).getByRole("button", { name: "Next" }));
    return { api, user, dialog: await screen.findByRole("dialog", { name: "Import “Theirs”" }) };
  }

  async function goTo(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, folder: string) {
    const path = within(dialog).getByRole("textbox", { name: "Path" });
    await waitFor(() => expect(path).not.toHaveValue(""));
    await user.clear(path);
    await user.type(path, `${folder}{Enter}`);
  }

  it("says what it brings before anything is imported", async () => {
    const { api, dialog } = await received({
      nodes: 4, runs: true, functions: [{ name: "clean", sha256: "x", trusted: false }],
      packages: [{ name: "scipy", version: "1.2", installed: null }],
      missing: [
        { kind: "component", name: "Large", nodes: [{ id: "n", kind: "subpipeline", label: "Big ones", config: {} }] },
        { kind: "parameter", name: "low", nodes: [] },
        { kind: "snapshot", name: "j", file: "j.parquet", nodes: [{ id: "j", kind: "combine", label: "Both", config: {} }] },
      ],
    });
    expect(dialog).toHaveTextContent("Workflow with 4 nodes");
    expect(dialog).toHaveTextContent("with Databroom GUI 1.0.2");
    expect(dialog).toHaveTextContent("It has code of its own: clean. It will not run until you review it.");
    expect(dialog).toHaveTextContent("packages that are not installed here: scipy");
    expect(dialog).toHaveTextContent("“Big ones” follows “Large”, which this project does not have.");
    expect(dialog).toHaveTextContent("A value for the parameter “low”.");
    expect(dialog).toHaveTextContent("The snapshot of “Both”.");
    expect(dialog).toHaveTextContent("The record of its runs");
    expect(sent(api, "/workflows/import")).toEqual([]);
  });

  it("reads its own files or those of the project, and lets others be chosen", async () => {
    const { api, user, dialog } = await received({
      sources: [
        coming({ node: "in", name: "in", file: "in.csv", path: "data/in.csv", status: "inside", bytes: 10, dataset: "ds_1" }),
        coming({ node: "ventas", name: "ventas", file: "v.csv", path: "D:\\v.csv", status: "missing", dataset: "ds_1" }),
        coming({ node: "one", name: "one", file: "one.csv", path: "D:\\one.csv", status: "missing" }),
        coming({ node: "two", name: "two", file: "two.csv", path: "D:\\two.csv", status: "missing" }),
        coming({ node: "none", name: "none" }),
      ],
    });
    const choice = (name: string) => within(dialog).getByRole("combobox", { name });
    expect(choice("in")).toHaveDisplayValue("The file it brings: in.csv (10 B)");
    expect(choice("ventas")).toHaveDisplayValue("Dataset of the project: ventas");
    expect(choice("one")).toHaveDisplayValue("Choose it later: one.csv is not here");
    expect(choice("one")).toHaveAccessibleDescription(/will not run until you choose/);
    expect(choice("none")).toHaveDisplayValue(/does not say which file/);

    await user.click(within(dialog).getByRole("button", { name: "Choose a file… one" }));
    const files = await screen.findByRole("dialog", { name: "Choose the file of one" });
    await goTo(user, files, "C:\\Data");
    await user.click(await within(files).findByRole("button", { name: /old\.pkl/ }));
    expect(within(files).getByRole("alert")).toHaveTextContent("Import it as a dataset first");
    expect(within(files).getByRole("button", { name: "Use this file" })).toBeDisabled();
    await user.click(within(files).getByRole("button", { name: /one\.csv/ }));
    await user.click(within(files).getByRole("button", { name: "Use this file" }));

    // the one beside it with the name of another that is missing is chosen too
    const again = await screen.findByRole("dialog", { name: "Import “Theirs”" });
    expect(within(again).getByRole("combobox", { name: "two" })).toHaveDisplayValue("Another file: two.csv");
    await user.selectOptions(within(again).getByRole("combobox", { name: "in" }), "Dataset of the project: ventas");
    await user.click(within(again).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Workflow" })).toHaveDisplayValue("Theirs"));
    expect(sent(api, "/workflows/import")).toEqual([{
      path: FILE,
      sources: {
        in: { dataset: "ds_1" }, ventas: { dataset: "ds_1" }, one: { file: "C:\\Data\\one.csv" }, two: { file: "C:\\Data\\two.csv" },
      },
    }]);
  });

  it("goes back to choose another file, and says why one cannot be read", async () => {
    const { api, user, dialog } = await received({});
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    const files = await screen.findByRole("dialog", { name: "Import a workflow" });
    await goTo(user, files, "C:\\Data");
    await user.click(await within(files).findByRole("button", { name: /sent\.broomflow/ }));
    delete api.workflows.files[FILE];
    await user.click(within(files).getByRole("button", { name: "Next" }));
    expect(await within(files).findByRole("alert")).toHaveTextContent("does not exist");
  });
});

describe("a source with a file of its own", () => {
  it("does not need a dataset with its name, and can read another file", async () => {
    const definition = { path: "D:\\theirs.csv", file_type: "csv", read_options: { sep: ";" }, sha256: "x", steps: [] };
    const { api, user } = open(source({ source: "theirs", definition }));
    api.folders["C:\\Data"] = {
      ...api.folders.default, path: "C:\\Data", entries: [],
      files: [
        { name: "one.csv", path: "C:\\Data\\one.csv", file_type: "csv", size: 100 },
        { name: "one.xlsx", path: "C:\\Data\\one.xlsx", file_type: "excel", size: 100 },
      ],
    };
    renderAt("/m/pipeline-builder");
    const node = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.react-flow__node[data-id="s"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(node).toHaveAccessibleName("theirs");
    node.click();
    const panel = await screen.findByRole("region", { name: "Selection" });
    expect(panel).toHaveTextContent("D:\\theirs.csv");
    const choose = async (file: RegExp) => {
      await user.click(within(panel).getByRole("button", { name: "Choose another file…" }));
      const files = await screen.findByRole("dialog", { name: "Choose the file of theirs" });
      const path = within(files).getByRole("textbox", { name: "Path" });
      await waitFor(() => expect(path).not.toHaveValue(""));
      await user.clear(path);
      await user.type(path, "C:\\Data{Enter}");
      await user.dblClick(await within(files).findByRole("button", { name: file }));
    };
    const saved = () => api.workflows.documents.wf_a.definition.nodes[0].config.definition;
    await choose(/one\.csv/);
    // how it is read stays while it is of the same type, and it is not the file it was
    await waitFor(() => expect(saved()).toEqual({ path: "C:\\Data\\one.csv", file_type: "csv", read_options: { sep: ";" }, steps: [] }));
    await choose(/one\.xlsx/);
    await waitFor(() => expect(saved()).toMatchObject({ path: "C:\\Data\\one.xlsx", file_type: "excel", read_options: {} }));
  });

  it("says that a dataset is missing only when it has no file", () => {
    const said = (config: Record<string, unknown>) => nodeText(i18n.t, source(config).definition.nodes[0], [], []).warning;
    expect(said({ source: "x" })).toContain("no dataset “x”");
    expect(said({ source: "x", definition: { path: "a.csv" } })).toBeUndefined();
    expect(ownFile({ id: "o", kind: "output", config: { definition: { path: "a.csv" } } })).toBeNull();
  });
});
