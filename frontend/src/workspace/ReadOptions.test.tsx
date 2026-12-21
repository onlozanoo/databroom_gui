import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectState } from "../api/types";
import i18n from "../i18n";
import { useHistoryView } from "../modules/data-cleaning/history";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { useWorkspaceDialogs } from "./store";

const STEP = { id: "st_1", enabled: true, function: "clean_columns", args: [], kwargs: {} };

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useHistoryView.setState({ view: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
});

afterEach(() => vi.unstubAllGlobals());

/** A dataset of ventas.csv read with ``read`` (and ``change`` applied to its entry), with one step. */
function setup(read: Record<string, unknown>, change: (project: ProjectState) => void = () => {}) {
  const project = makeProjectWithDataset("Ventas", [STEP]);
  project.manifest.sources.ventas.read_options = read;
  change(project);
  const api = installFakeApi({ project, previews: { ds_1: makePreview("ds_1") } });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  return { api, user };
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("grid");
  await user.click(screen.getByRole("button", { name: "Importar" }));
  await user.click(await screen.findByRole("menuitem", { name: "Opciones de lectura…" }));
  return screen.findByRole("dialog", { name: "Opciones de lectura de «ventas»" });
}

describe("read options of a dataset", () => {
  it("starts from how the dataset is read and reads it in another way, keeping its steps", async () => {
    const { api, user } = setup({ sep: ";", encoding: "latin-1" }, (project) => {
      project.manifest.datasets[0].engine = "polars";
    });
    const dialog = await open(user);
    expect(within(dialog).getByLabelText("Separador")).toHaveValue(";");
    expect(within(dialog).getByLabelText("Codificación")).toHaveValue("latin-1");
    expect(within(dialog).getByLabelText("Motor")).toHaveValue("polars");
    expect(within(dialog).getByText(/^Su paso se conserva/)).toBeInTheDocument();
    expect(await within(dialog).findByRole("columnheader", { name: "amount" })).toBeInTheDocument();
    // the preview and the count read the dataset's source, not a path of the interface
    const read = api.calls.filter((call) => call.url === "/api/datasets/import-preview");
    expect(read.at(-1)?.body).toEqual({ dataset_id: "ds_1", sep: ";", encoding: "latin-1" });
    await waitFor(() => expect(api.calls.some((call) => call.url === "/api/datasets/count-rows")).toBe(true));
    expect(await within(dialog).findByRole("textbox", { name: "Número de filas" })).toHaveValue("12.480");

    await user.selectOptions(within(dialog).getByLabelText("Separador"), ",");
    expect(await within(dialog).findByRole("columnheader", { name: "order_id;amount" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.calls.find((call) => call.method === "PUT")).toMatchObject({
      url: "/api/datasets/ds_1/source",
      body: { sep: ",", encoding: "latin-1", sample: { rows: 0, take: "first" }, engine: "polars" },
    });
    expect(screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" })).toBeEnabled();
  });

  it("shows a separator of its own and the rows the dataset works on", async () => {
    const { user } = setup({ sep: "~" }, (project) => {
      project.manifest.datasets[0].sample = { rows: 100, take: "last" };
      project.samples = { ds_1: { rows: 100, take: "last", editable: false, full: null } };
    });
    const dialog = await open(user);
    expect(within(dialog).getByLabelText("Separador")).toHaveValue("custom");
    expect(within(dialog).getByLabelText("Separador personalizado")).toHaveValue("~");
    expect(await within(dialog).findByRole("textbox", { name: "Número de filas" })).toHaveValue("100");
    expect(within(dialog).getByRole("radio", { name: "Últimas" })).toBeChecked();
    expect(within(dialog).getByLabelText("Motor")).toHaveValue("auto");
  });

  it("offers the sheets of an Excel source starting from the one it reads", async () => {
    const { api, user } = setup({ sheet_name: "Notas" }, (project) => {
      project.manifest.sources.ventas = { path: "C:\\Data\\libro.xlsx", storage: "linked", file_type: "excel",
                                          read_options: { sheet_name: "Notas" } };
    });
    const dialog = await open(user);
    expect(within(dialog).queryByLabelText("Separador")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Hoja")).toHaveValue("Notas");
    expect(await within(dialog).findByRole("columnheader", { name: "nota" })).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText("Hoja"), "Ventas");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Aplicar" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.calls.find((call) => call.method === "PUT")?.body).toMatchObject({ sheet: "Ventas" });
    expect(api.project?.manifest.sources.ventas.read_options).toEqual({ sheet_name: "Ventas" });
  });

  it("cannot be opened while an earlier state is shown", async () => {
    const { user } = setup({ sep: ";" });
    await screen.findByRole("grid");
    useHistoryView.setState({ view: { datasetId: "ds_1", at: 0 } });
    await user.click(screen.getByRole("button", { name: "Importar" }));
    expect(await screen.findByRole("menuitem", { name: "Opciones de lectura…" })).toHaveAttribute("aria-disabled", "true");
  });
});
