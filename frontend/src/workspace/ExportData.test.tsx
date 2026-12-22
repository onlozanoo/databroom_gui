import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { useHistoryView } from "./historyView";
import { useProjectDialogs } from "../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { useWorkspaceDialogs } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null, pipelineFolder: null, exportFolder: null });
  useHistoryView.setState({ view: null });
});

afterEach(() => vi.unstubAllGlobals());

const panel = () => screen.getByRole("complementary", { name: "Espacio de trabajo" });
const withSteps = () =>
  makeProjectWithDataset("Ventas", [
    { id: "st_1", enabled: true, function: "rename_columns", args: [], kwargs: { mapping: { amount: "total" } } },
    { id: "st_2", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
  ]);
const exportBodies = (api: ReturnType<typeof installFakeApi>) =>
  api.calls.filter((call) => call.url === "/api/datasets/ds_1/export").map((call) => call.body);

async function openExport(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Exportar" }));
  await user.click(await screen.findByRole("menuitem", { name: "Datos…" }));
  return screen.findByRole("dialog", { name: "Exportar datos" });
}

describe("Export data", () => {
  it("exports the current state as CSV, asking before replacing a file, without changing the project", async () => {
    const api = installFakeApi({ project: withSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    let dialog = await openExport(user);
    expect(dialog).toHaveTextContent("Se exporta el estado actual de «ventas», con todas sus filas.");
    expect(within(dialog).getByLabelText("Nombre del archivo")).toHaveValue("ventas");
    expect(within(dialog).getByRole("radio", { name: "CSV (.csv)" })).toBeChecked();
    expect(dialog).toHaveTextContent("Se guarda como <nombre>.csv en la carpeta mostrada.");
    expect(dialog).toHaveTextContent("El archivo no se añade al proyecto.");
    await within(dialog).findByRole("list", { name: "Carpetas en C:\\Docs\\Databroom" });
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByText("Exportadas 12.480 filas · 2 columnas en:")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("C:\\Docs\\Databroom\\ventas.csv");
    await user.click(within(dialog).getByText("Cerrar", { selector: "button" }));

    // same file again: confirm before replacing; the folder is remembered
    dialog = await openExport(user);
    await within(dialog).findByRole("list", { name: "Carpetas en C:\\Docs\\Databroom" });
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Ya existe C:\\Docs\\Databroom\\ventas.csv. Pulsa Reemplazar para sobrescribirlo.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Reemplazar" }));
    expect(await within(dialog).findByText(/^Exportadas/)).toBeInTheDocument();

    const request = { folder: "C:\\Docs\\Databroom", name: "ventas", format: "csv" };
    expect(exportBodies(api)).toEqual([request, request, { ...request, overwrite: true }]);
    expect(api.project?.dirty).toBe(false);
    expect(screen.queryByText("Sin guardar")).not.toBeInTheDocument();
  });

  it("chooses the folder and format; a source file of the project is never replaced", async () => {
    const api = installFakeApi({ project: withSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    const dialog = await openExport(user);
    await user.dblClick(await within(dialog).findByRole("button", { name: /^Data/ }));
    await within(dialog).findByRole("list", { name: "Carpetas en C:\\Data" });
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "No se puede reemplazar un archivo de origen ni el manifiesto del proyecto.",
    );
    expect(within(dialog).queryByRole("button", { name: "Reemplazar" })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("radio", { name: "Excel (.xlsx)" }));
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument(); // changing a choice clears the error
    expect(dialog).toHaveTextContent("Se guarda como <nombre>.xlsx en la carpeta mostrada.");
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByText("C:\\Data\\ventas.xlsx")).toBeInTheDocument();
    expect(exportBodies(api).at(-1)).toEqual({ folder: "C:\\Data", name: "ventas", format: "xlsx" });
  });

  it("waits for the folder it goes to: nothing is written in the one before", async () => {
    const api = installFakeApi({ project: withSteps(), previews: { ds_1: makePreview("ds_1") } });
    const answer = globalThis.fetch;
    let release = () => {};
    const late = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (/\/api\/fs\/folders\?.*Data$/.test(String(input))) await late; // the listing of C:\Data is slow
      return answer(input, init);
    });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    const dialog = await openExport(user);
    await within(dialog).findByRole("list", { name: "Carpetas en C:\\Docs\\Databroom" });
    const path = within(dialog).getByRole("textbox", { name: "Ruta" });
    await user.clear(path);
    await user.type(path, "C:\\Data{Enter}");
    expect(within(dialog).getByRole("button", { name: "Exportar" })).toBeDisabled();
    release();
    await within(dialog).findByRole("list", { name: "Carpetas en C:\\Data" });
    await user.click(within(dialog).getByRole("radio", { name: "Excel (.xlsx)" }));
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByText("C:\\Data\\ventas.xlsx")).toBeInTheDocument();
    expect(exportBodies(api).map((body) => (body as { folder: string }).folder)).toEqual(["C:\\Data"]);
  });

  it("exports the earlier state being viewed and says which step it is", async () => {
    const api = installFakeApi({ project: withSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    const steps = within(panel()).getByRole("list", { name: "Pasos" });
    await user.click(within(steps).getByRole("button", { name: /^Renombrar variables/ }));
    expect(await screen.findByText("Viendo paso 1 de 2")).toBeInTheDocument();
    await screen.findByRole("grid");

    await user.click(screen.getByRole("button", { name: "Exportar" }));
    expect(await screen.findByRole("menuitem", { name: "Pasos como pipeline…" })).toHaveAttribute("data-disabled");
    await user.click(screen.getByRole("menuitem", { name: "Datos…" }));
    const dialog = await screen.findByRole("dialog", { name: "Exportar datos" });
    expect(dialog).toHaveTextContent("Se exporta «ventas» tras el paso 1 de 2, con todas sus filas.");
    await user.click(within(dialog).getByRole("radio", { name: "Parquet (.parquet)" }));
    await within(dialog).findByRole("list", { name: "Carpetas en C:\\Docs\\Databroom" });
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByText("Exportadas 13.480 filas · 2 columnas en:")).toBeInTheDocument();
    expect(exportBodies(api)).toEqual([{ folder: "C:\\Docs\\Databroom", name: "ventas", format: "parquet", at: 1 }]);
    expect(screen.getByText("Viendo paso 1 de 2")).toBeInTheDocument(); // still viewing; nothing changed
    expect(api.project?.manifest.datasets[0].steps).toHaveLength(2);
  });
});
