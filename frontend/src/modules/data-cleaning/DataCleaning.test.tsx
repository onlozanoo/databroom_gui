import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProject, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
});

afterEach(() => vi.unstubAllGlobals());

const panel = () => screen.getByRole("complementary", { name: "Espacio de trabajo" });
const statusBar = () => screen.getByRole("contentinfo", { name: "Barra de estado" });

describe("Data Cleaning", () => {
  it("imports a file chosen in the file browser, with separator and copy options", async () => {
    const api = installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");

    await user.click(await within(await screen.findByRole("main")).findByRole("button", { name: "Importar datos" }));
    const dialog = await screen.findByRole("dialog", { name: "Importar datos" });
    await user.click(await within(dialog).findByRole("button", { name: "Data" }));
    const file = await within(dialog).findByRole("button", { name: /ventas\.csv/ });
    expect(within(dialog).getByRole("button", { name: "Importar" })).toBeDisabled();
    expect(within(dialog).queryByLabelText("Hoja")).not.toBeInTheDocument();

    await user.click(file);
    expect(file).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByLabelText("Nombre del dataset")).toHaveAttribute("placeholder", "ventas");
    await user.selectOptions(within(dialog).getByLabelText("Separador"), "Punto y coma (;)");
    await user.click(within(dialog).getByRole("checkbox", { name: /Copiar el archivo al proyecto/ }));
    await user.click(within(dialog).getByRole("button", { name: "Importar" }));

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const request = api.calls.find((call) => call.url === "/api/datasets/import");
    expect(request?.body).toEqual({ path: "C:\\Data\\ventas.csv", copy: true, name: "ventas", sep: ";" });

    expect(await screen.findByText("12.480 filas · 2 columnas")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "ventas" })).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "ventas" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("Sin guardar")).toBeInTheDocument();
    expect(within(statusBar()).getByText("Motor: Polars")).toBeInTheDocument();
    expect(within(statusBar()).getByText("Filas: 12.480")).toBeInTheDocument();
  });

  it("offers the sheet only for Excel files", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(await within(await screen.findByRole("main")).findByRole("button", { name: "Importar datos" }));
    const dialog = await screen.findByRole("dialog", { name: "Importar datos" });
    await user.click(await within(dialog).findByRole("button", { name: "Data" }));
    await user.click(await within(dialog).findByRole("button", { name: /libro\.xlsx/ }));
    expect(within(dialog).getByLabelText("Hoja")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Separador")).not.toBeInTheDocument();
  });

  it("shows column type, missing values and nulls in the table", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    renderAt("/m/data-cleaning");
    const table = await screen.findByRole("table");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers[1]).toHaveTextContent("order_idInt64Sin nulos");
    expect(headers[2]).toHaveTextContent("amountFloat643 nulos (0 %)");
    // virtualized: the table announces every row but only the visible ones (plus overscan) are rendered
    expect(table).toHaveAttribute("aria-rowcount", "12481");
    const rendered = within(table).getAllByRole("row");
    expect(rendered.length).toBeGreaterThan(3);
    expect(rendered.length).toBeLessThan(60);
    expect(within(table).getByText("null")).toBeInTheDocument();
    expect(within(panel()).getByText("Origen")).toBeInTheDocument();
    expect(within(panel()).getByText("ventas.csv")).toBeInTheDocument();
  });

  it("loads row windows past the preview and when scrolling to the end", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    renderAt("/m/data-cleaning");
    const table = await screen.findByRole("table");
    // the preview carried 2 rows: the rest of the first window is requested from the backend
    const third = await within(table).findByRole("rowheader", { name: "3" });
    await vi.waitFor(() => expect(third.closest("tr")).toHaveTextContent("3331.5"));
    expect(api.calls.some((call) => call.url === "/api/datasets/ds_1/rows?offset=0&limit=200")).toBe(true);

    const scroller = screen.getByRole("region", { name: "12.480 filas · 2 columnas" });
    scroller.scrollTop = 12480 * 28;
    fireEvent.scroll(scroller);
    const lastRow = await within(table).findByRole("rowheader", { name: "12.480" });
    await vi.waitFor(() => expect(lastRow.closest("tr")).toHaveTextContent("12.48012480131040"));
    expect(api.calls.some((call) => call.url === "/api/datasets/ds_1/rows?offset=12400&limit=200")).toBe(true);
    expect(within(table).queryByRole("rowheader", { name: "1" })).not.toBeInTheDocument();
  });

  it("applies a step from a menu, refreshes the table and lists the step", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");

    await user.click(screen.getByRole("button", { name: "Transformar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renombrar columna…" }));
    const dialog = await screen.findByRole("dialog", { name: "Renombrar columna" });
    const apply = within(dialog).getByRole("button", { name: "Aplicar paso" });
    expect(apply).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText("Columna"), "amount");
    await user.type(within(dialog).getByLabelText("Nuevo nombre"), "total");
    await user.click(apply);

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const request = api.calls.find((call) => call.url === "/api/datasets/ds_1/steps");
    expect(request?.body).toEqual({ function: "rename_columns", kwargs: { mapping: { amount: "total" } } });
    expect(await within(screen.getByRole("table")).findByText("total")).toBeInTheDocument();
    const steps = within(panel()).getByRole("list", { name: "Pasos" });
    expect(within(steps).getByText("Renombrar columna")).toBeInTheDocument();
    expect(within(steps).getByText("amount → total")).toBeInTheDocument();
    expect(screen.getByText("Sin guardar")).toBeInTheDocument();
  });

  it("keeps the dialog open and explains a failed step", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Transformar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renombrar columna…" }));
    const dialog = await screen.findByRole("dialog", { name: "Renombrar columna" });
    await user.type(within(dialog).getByLabelText("Nuevo nombre"), "fail{Enter}");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("No se pudo aplicar la operación: Core said no");
  });

  it("builds drop-columns and remove-empty-rows steps from their forms", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");

    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Eliminar columnas…" }));
    let dialog = await screen.findByRole("dialog", { name: "Eliminar columnas" });
    await user.click(within(dialog).getByRole("checkbox", { name: "order_id" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "amount" }));
    expect(within(dialog).getByText("No puedes eliminar todas las columnas.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Aplicar paso" })).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: "order_id" }));
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Quitar filas vacías…" }));
    dialog = await screen.findByRole("dialog", { name: "Quitar filas vacías" });
    const threshold = within(dialog).getByLabelText("Mínimo de valores no vacíos por fila (%)");
    expect(threshold).toHaveValue(90);
    await user.clear(threshold);
    await user.type(threshold, "50");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const bodies = api.calls.filter((call) => call.url === "/api/datasets/ds_1/steps").map((call) => call.body);
    expect(bodies).toEqual([
      { function: "select_columns", kwargs: { columns: ["amount"], mode: "drop" } },
      { function: "remove_empty_rows", kwargs: { threshold: 0.5 } },
    ]);
  });

  it("standardizes column names with Core's clean_columns options", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Transformar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Estandarizar nombres de columnas…" }));
    const dialog = await screen.findByRole("dialog", { name: "Estandarizar nombres de columnas" });
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.calls.find((call) => call.url === "/api/datasets/ds_1/steps")?.body).toEqual({
      function: "clean_columns",
      kwargs: { remove_empty: false, snake_case: true, remove_accents: false },
    });
  });

  it("explains a missing source file with its path", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas") });
    renderAt("/m/data-cleaning");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No se encuentra el archivo de origen del dataset.");
    expect(alert).toHaveTextContent("C:\\Data\\moved.csv");
    expect(screen.getByRole("button", { name: "Limpiar" })).toBeDisabled();
  });

  it("removes a dataset from the project after confirming", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");
    await user.click(within(panel()).getByRole("button", { name: "Quitar «ventas» del proyecto" }));
    const dialog = await screen.findByRole("dialog", { name: "Quitar dataset" });
    expect(dialog).toHaveTextContent("El archivo de datos no se borra.");
    await user.click(within(dialog).getByRole("button", { name: "Quitar del proyecto" }));
    expect(await screen.findByText("Todavía no hay datos")).toBeInTheDocument();
    expect(within(statusBar()).getByText("Filas: —")).toBeInTheDocument();
  });
});
