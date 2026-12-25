import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReceivedProject } from "../api/bundles";
import i18n from "../i18n";
import { installFakeApi, makeProjectWithDataset } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { useProjectDialogs } from "./actions";

const FILE = "C:\\Data\\ventas.broomflow";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useProjectDialogs.setState({ dialog: null, error: null });
});

afterEach(() => vi.unstubAllGlobals());

const sent = (api: ReturnType<typeof installFakeApi>, url: string) =>
  api.calls.filter((call) => call.method !== "GET" && call.url === `/api${url}`).map((call) => call.body);

async function goTo(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, folder: string) {
  const path = within(dialog).getByRole("textbox", { name: "Path" });
  await waitFor(() => expect(path).not.toHaveValue(""));
  await user.clear(path);
  await user.type(path, `${folder}{Enter}`);
}

describe("exporting a project", () => {
  async function open(contents: Parameters<typeof Object.assign>[0]) {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas") });
    Object.assign(api.workflows.bundles.project, contents);
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Export…" }));
    const dialog = await screen.findByRole("dialog", { name: "Export the project" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Export" })).toBeEnabled());
    return { api, user, dialog };
  }

  it("sends the data only when it is ticked, and says what stays here", async () => {
    const { api, user, dialog } = await open({
      counts: { dataset: 2, workflow: 1, script: 2, runs: 1, version: 3 }, bytes: { script: 100, runs: 900, version: 2048 },
      files: [
        { role: "data", name: "ventas", path: "C:\\Data\\ventas.csv", file: "ventas.csv", bytes: 1024, needed: true, refused: null },
        { role: "data", name: "gone", path: "C:\\Data\\gone.csv", file: "gone.csv", bytes: null, needed: true, refused: "missing" },
      ],
      parameters: [{ id: "low", type: "integer", value: 5 }, { id: "password", type: "string", value: "s3cr3t" }],
      requires: [{ kind: "parameter", name: "token" }],
      left_out: [{ kind: "pipeline", name: "Old", reason: "unreadable" }],
    });
    expect(dialog).toHaveTextContent("Always: 2 datasets, 1 workflow.");
    expect(dialog).toHaveTextContent("1 saved pipeline: Old (its file is damaged)");
    expect(dialog).toHaveTextContent("take their value from this computer, which does not go: token.");
    const box = (name: RegExp) => within(dialog).getByRole("checkbox", { name });
    for (const name of [/^Data of its sources \(1 file, 1 KB\)/, /^3 older versions/, /^The record of the runs/]) {
      expect(box(name)).not.toBeChecked();
    }
    expect(box(/^2 scripts/)).toBeChecked();
    expect(box(/^low = 5/)).toBeChecked();
    await user.click(box(/^Data of its sources/));
    await user.click(box(/^2 scripts/));
    await user.click(box(/^password/));
    api.workflows.bundles.requires = [{ kind: "data", name: "gone", file: "datasets/gone.csv" }];
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    expect(await within(dialog).findByRole("status")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("C:\\Docs\\Databroom\\Ventas.broomflow");
    expect(dialog).toHaveTextContent("The data of “gone”");
    expect(sent(api, "/project/bundle")).toEqual([{
      folder: "C:\\Docs\\Databroom", name: "Ventas", overwrite: false, include: ["data"], parameters: ["low"],
    }]);
  });
});

describe("importing a project", () => {
  async function received(brings: Partial<ReceivedProject> | string, dirty = false) {
    const project = dirty ? { ...makeProjectWithDataset("Mine"), dirty } : null;
    const api = installFakeApi({ project });
    api.workflows.bundles.projects[FILE] = brings;
    api.folders["C:\\Data"] = {
      ...api.folders.default, path: "C:\\Data", entries: [],
      files: ["a.csv", "b.csv"].map((name) => ({ name, path: `C:\\Data\\${name}`, file_type: "csv", size: 100 })),
    };
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Import…" }));
    if (dirty) await user.click(await screen.findByRole("button", { name: "Discard changes" }));
    const files = await screen.findByRole("dialog", { name: "Import a project" });
    await goTo(user, files, "C:\\Data");
    await user.dblClick(await within(files).findByRole("button", { name: /ventas\.broomflow/ }));
    return { api, user, files };
  }

  it("shows what it brings and makes a new project of it", async () => {
    const { api, user } = await received({
      datasets: ["a", "b"], workflows: ["Monthly"], scripts: ["report"], runs: true, skipped: ["pandas.py"],
      functions: [{ name: "clean", sha256: "x", trusted: true }], parameters: [{ name: "token", type: "string" }],
      missing: [
        { place: "datasets/a.csv", kind: "data", names: ["a"], file: "a.csv" },
        { place: "datasets/b.csv", kind: "data", names: ["b", "b2"], file: "b.csv" },
        { place: "snapshots/x.parquet", kind: "snapshot", names: ["loans"], file: "x.parquet" },
      ],
    });
    const dialog = await screen.findByRole("dialog", { name: "Import “Ventas”" });
    for (const text of [
      "2 datasets: a, b", "1 workflow: Monthly", "1 script: report", "The record of its runs", "code that you already allowed", "pandas.py",
      "need a value on this computer: token", "Some snapshots did not come either (loans)", "a.csv did not come",
    ]) expect(dialog).toHaveTextContent(text);
    expect(sent(api, "/projects/import")).toEqual([]);

    await user.click(within(dialog).getByRole("button", { name: "Choose a file… a" }));
    const files = await screen.findByRole("dialog", { name: "Choose the file of a" });
    await goTo(user, files, "C:\\Data");
    await user.dblClick(await within(files).findByRole("button", { name: /a\.csv/ }));
    const again = await screen.findByRole("dialog", { name: "Import “Ventas”" });
    expect(again).toHaveTextContent("C:\\Data\\b.csv"); // it was beside the other one

    const name = within(again).getByRole("textbox", { name: "Project name" });
    await user.clear(name);
    await user.type(name, "Received{Enter}");
    expect(await screen.findByRole("dialog", { name: "Choose a module" })).toBeInTheDocument();
    expect(sent(api, "/projects/import")).toEqual([{
      path: FILE, parent: "C:\\Docs\\Databroom", name: "Received", discard: false,
      files: { "datasets/a.csv": "C:\\Data\\a.csv", "datasets/b.csv": "C:\\Data\\b.csv" },
    }]);
  });

  it("asks about the changes that are not saved first, and says why a file is refused", async () => {
    const { user, files } = await received("bundle_of_workflow", true);
    expect(await within(files).findByRole("alert")).toHaveTextContent("Import it from the Pipeline Builder");
    await user.click(within(files).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
