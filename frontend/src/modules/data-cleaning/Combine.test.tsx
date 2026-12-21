import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectState, SnapshotEntry } from "../../api/types";
import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { OPERATIONS } from "../../test/operations";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useHistoryView } from "../../workspace/historyView";
import { buildKwargs, initialValues, valuesFromKwargs } from "../../operations/form";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useHistoryView.setState({ view: null });
});

afterEach(() => vi.unstubAllGlobals());

const SNAPSHOT: SnapshotEntry = {
  id: "sn_1", alias: "clientes", name: "clientes", path: "snapshots/clientes_1.parquet", sha256: "a".repeat(64),
  rows: 3, columns: 2, schema: [{ name: "client", dtype: "Int64" }, { name: "name", dtype: "String" }],
  origin: { dataset: "ds_2", name: "clientes", state: "s1" },
};

function twoDatasets(steps: ProjectState["manifest"]["datasets"][0]["steps"] = [], snapshots: SnapshotEntry[] = []) {
  const project = makeProjectWithDataset("Ventas", steps);
  project.manifest.sources.clientes = { path: "C:\\Data\\clientes.csv", storage: "linked", file_type: "csv" };
  project.manifest.datasets.push({ id: "ds_2", name: "clientes", source: "clientes", steps: [] });
  project.manifest.snapshots = snapshots;
  return project;
}

const setup = (project = twoDatasets(), extra: Parameters<typeof installFakeApi>[0] = {}) => {
  const api = installFakeApi({
    project,
    previews: {
      ds_1: makePreview("ds_1", ["order_id", "amount", "client"]),
      ds_2: makePreview("ds_2", ["client", "name"]),
    },
    ...extra,
  });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  return { api, user };
};

const join = OPERATIONS.find((operation) => operation.name === "join")!;
const snapshotsSection = () => screen.getByRole("list", { name: "Snapshots" });

describe("Combine menu", () => {
  it("joins with another dataset of the project", async () => {
    const { api, user } = setup();
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Cruzar conjuntos de datos…" }));
    const dialog = await screen.findByRole("dialog", { name: "Cruzar conjuntos de datos" });

    const other = within(dialog).getByLabelText(/^other/);
    const options = within(other).getAllByRole("option").map((option) => option.textContent);
    expect(options[0]).toBe("Elige un dataset o un snapshot");
    expect(options.slice(1)).toEqual(["clientes · estado actual, se congela en un snapshot al aplicar"]);
    await user.selectOptions(other, "ds_2");

    // keys of the other side: its columns join this dataset's ones
    const rightOn = within(dialog).getByRole("group", { name: /^right_on/ });
    await waitFor(() => expect(within(rightOn).getByRole("checkbox", { name: "name" })).toBeInTheDocument());
    const leftOn = within(dialog).getByRole("group", { name: /^left_on/ });
    expect(within(leftOn).queryByRole("checkbox", { name: "name" })).toBeNull();
    await user.click(within(within(dialog).getByRole("group", { name: /^on/ })).getByRole("checkbox", { name: "client" }));

    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const call = api.calls.find((item) => item.method === "POST" && item.url === "/api/datasets/ds_1/steps")!;
    expect(call.body).toMatchObject({ function: "join", kwargs: { other: "ds_2", on: ["client"] } });

    const item = within(snapshotsSection()).getByText("clientes").closest("li")!;
    expect(item).toHaveTextContent("De clientes · 12480 × 2 · Lo usa ventas");
    expect(within(item).getByRole("button", { name: "Eliminar el snapshot clientes" })).toBeDisabled();
    expect(within(item).getByRole("button", { name: "Eliminar el snapshot clientes" })).toHaveAttribute(
      "title", "Lo usan pasos: no se puede eliminar");
  });

  it("offers existing snapshots and never the dataset itself", async () => {
    const { user } = setup(twoDatasets([], [SNAPSHOT]), {
      snapshots: { sn_1: { used_by: [], origin_missing: false, outdated: true, file_missing: false, error: null } },
    });
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Cruzar conjuntos de datos…" }));
    const dialog = await screen.findByRole("dialog", { name: "Cruzar conjuntos de datos" });
    const other = within(dialog).getByLabelText(/^other/);
    const groups = within(other).getAllByRole("group").map((group) => group.getAttribute("label"));
    expect(groups).toEqual(["Datasets del proyecto (estado actual)", "Snapshots"]);
    expect(within(other).getByRole("option", { name: "clientes · 3 × 2 · Desactualizado: su dataset cambió" }))
      .toHaveValue("clientes");
    expect(within(other).queryByRole("option", { name: /^ventas/ })).toBeNull();
    // a snapshot's columns come from its schema
    await user.selectOptions(other, "clientes");
    const rightOn = within(dialog).getByRole("group", { name: /^right_on/ });
    expect(within(rightOn).getByRole("checkbox", { name: "name" })).toBeInTheDocument();
  });

  it("explains why a combination is refused", async () => {
    const { user } = setup();
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Cruzar conjuntos de datos…" }));
    const dialog = await screen.findByRole("dialog", { name: "Cruzar conjuntos de datos" });
    // the field never offers it, but a step edited by hand could name the dataset itself
    await user.selectOptions(within(dialog).getByLabelText(/^other/), "ds_2");
    vi.mocked(fetch).mockImplementationOnce(async () => new Response(JSON.stringify({
      detail: { code: "input_failing", message: "fails", path: null, details: { dataset: "clientes" } } }), { status: 409 }));
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Un paso del dataset «clientes» falla: corrígelo antes de usarlo.");
  });
});

describe("Snapshots section", () => {
  it("updates an outdated snapshot and undoes the update", async () => {
    const { api, user } = setup(twoDatasets([], [SNAPSHOT]), {
      snapshots: { sn_1: { used_by: ["ds_1"], origin_missing: false, outdated: true, file_missing: false, error: null } },
    });
    const list = await screen.findByRole("list", { name: "Snapshots" });
    const item = within(list).getByText("clientes").closest("li")!;
    expect(item).toHaveTextContent("Desactualizado: su dataset cambió");
    expect(within(item).queryByRole("button", { name: /Deshacer/ })).toBeNull();
    await user.click(within(item).getByRole("button", { name: "Actualizar el snapshot clientes" }));
    await waitFor(() => expect(item).not.toHaveTextContent("Desactualizado"));
    expect(api.calls.some((call) => call.method === "POST" && call.url === "/api/snapshots/sn_1/update")).toBe(true);
    expect(within(item).queryByRole("button", { name: "Actualizar el snapshot clientes" })).toBeNull();

    await user.click(within(item).getByRole("button", { name: "Deshacer la actualización del snapshot clientes" }));
    await waitFor(() => expect(item).toHaveTextContent("Desactualizado"));
    expect(api.calls.some((call) => call.url === "/api/snapshots/sn_1/revert")).toBe(true);
  });

  it("removes an unused snapshot after confirming", async () => {
    const { api, user } = setup(twoDatasets([], [SNAPSHOT]), {
      snapshots: { sn_1: { used_by: [], origin_missing: true, outdated: false, file_missing: false, error: null } },
    });
    const list = await screen.findByRole("list", { name: "Snapshots" });
    const item = within(list).getByText("clientes").closest("li")!;
    expect(item).toHaveTextContent("De clientes (eliminado) · 3 × 2 · Sin usar");
    await user.click(within(item).getByRole("button", { name: "Eliminar el snapshot clientes" }));
    const dialog = await screen.findByRole("dialog", { name: "¿Eliminar el snapshot clientes?" });
    await user.click(within(dialog).getByRole("button", { name: "Eliminar snapshot" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Snapshots" })).toBeNull());
    expect(api.calls.some((call) => call.method === "DELETE" && call.url === "/api/snapshots/sn_1")).toBe(true);
  });
});

describe("Pipelines that depend on data (D8)", () => {
  it("warns before and after saving", async () => {
    const steps = [
      { id: "st_1", enabled: true, function: "join", args: [], kwargs: { other: "clientes", on: ["client"] } },
      { id: "st_2", enabled: true, function: "edit_cells", args: [], kwargs: { edits: [] }, source: "grid" },
    ];
    const { user } = setup(twoDatasets(steps, [SNAPSHOT]), {
      snapshots: { sn_1: { used_by: ["ds_1"], origin_missing: false, outdated: false, file_missing: false, error: null } },
    });
    await screen.findByRole("grid");
    useWorkspaceDialogs.getState().show({ kind: "savePipeline", datasetId: "ds_1" });
    const dialog = await screen.findByRole("dialog", { name: /Guardar/ });
    expect(dialog).toHaveTextContent("Sus pasos combinan otros datasets");
    expect(dialog).toHaveTextContent("Tiene 1 paso de celdas editadas a mano");
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    const saved = await screen.findByRole("dialog", { name: /Guardar/ });
    await within(saved).findByRole("status");
    expect(saved).toHaveTextContent("Snapshot clientes copiado junto al archivo: el pipeline lo necesita.");
    expect(saved).toHaveTextContent("1 paso edita celdas a mano");
  });
});

describe("dataset fields", () => {
  it("starts empty, keeps the other side's keys and omits empty lists", () => {
    expect(initialValues(join, ["client"])).toMatchObject({ other: "", on: [], right_on: [] });
    const values = valuesFromKwargs(join, { other: "clientes", right_on: ["id_cliente"], left_on: ["gone"] }, ["client"]);
    expect(values).toMatchObject({ other: "clientes", right_on: ["id_cliente"], left_on: [] });
    expect(buildKwargs(join, values).kwargs).toEqual({ other: "clientes", right_on: ["id_cliente"] });
    expect(buildKwargs(join, initialValues(join, [])).errors).toEqual({ other: { code: "required" } });
    const concat = { ...join, name: "concat", params: [{ ...join.params[0], name: "others", kind: "datasets" }] };
    expect(buildKwargs(concat, { others: [] }).errors).toEqual({ others: { code: "required" } });
    expect(buildKwargs(concat, { others: ["a", "b"] }).kwargs).toEqual({ others: ["a", "b"] });
  });
});
