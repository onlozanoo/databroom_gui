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
  it("imports a file chosen in the file browser after previewing it with separator, encoding and copy", async () => {
    const api = installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");

    await user.click(await within(await screen.findByRole("main")).findByRole("button", { name: "Importar datos" }));
    let dialog = await screen.findByRole("dialog", { name: "Importar datos" });
    await user.click(await within(dialog).findByRole("button", { name: "Data" }));
    const file = await within(dialog).findByRole("button", { name: /ventas\.csv/ });
    expect(within(dialog).getByRole("button", { name: "Siguiente" })).toBeDisabled();
    await user.click(file);
    expect(file).toHaveAttribute("aria-pressed", "true");
    await user.click(within(dialog).getByRole("button", { name: "Siguiente" }));

    dialog = await screen.findByRole("dialog", { name: "Importar ventas.csv" });
    expect(within(dialog).getByLabelText("Nombre del dataset")).toHaveAttribute("placeholder", "ventas");
    expect(within(dialog).queryByLabelText("Hoja")).not.toBeInTheDocument();
    // read with Core's default (comma): one column, and the detected separator is suggested
    expect(await within(dialog).findByText("Primeras 50 filas · 1 columna")).toBeInTheDocument();
    expect(within(dialog).getByRole("columnheader", { name: "order_id;amount" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Parece separado por Punto y coma (;).");
    await user.click(within(dialog).getByRole("button", { name: "Usar" }));
    expect(within(dialog).getByLabelText("Separador")).toHaveValue(";");
    expect(await within(dialog).findByRole("columnheader", { name: "amount" })).toBeInTheDocument();
    expect(within(dialog).getByText("Primeras 50 filas · 2 columnas")).toBeInTheDocument();
    expect(within(dialog).queryByText(/^Parece separado/)).not.toBeInTheDocument();

    await user.selectOptions(within(dialog).getByLabelText("Codificación"), "latin-1");
    await user.click(within(dialog).getByRole("checkbox", { name: /Copiar el archivo al proyecto/ }));
    await vi.waitFor(() =>
      expect(api.calls.at(-1)?.body).toEqual({ path: "C:\\Data\\ventas.csv", sep: ";", encoding: "latin-1" }),
    );
    expect(api.project?.manifest.datasets).toEqual([]); // previews add nothing
    await user.click(within(dialog).getByRole("button", { name: "Importar" }));

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const request = api.calls.find((call) => call.url === "/api/datasets/import");
    expect(request?.body).toEqual({ path: "C:\\Data\\ventas.csv", copy: true, name: "ventas", engine: "auto",
                                    sep: ";", encoding: "latin-1" });
    const previews = api.calls.filter((call) => call.url === "/api/datasets/import-preview");
    expect(previews.length).toBeLessThanOrEqual(3); // requested once the options settle

    expect(await screen.findByText("12.480 filas · 2 columnas")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "ventas" })).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "ventas" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("Sin guardar")).toBeInTheDocument();
    expect(within(statusBar()).getByText("Motor: Polars")).toBeInTheDocument();
    expect(within(statusBar()).getByText("Filas: 12.480")).toBeInTheDocument();
  });

  it("accepts a custom separator of one symbol only", async () => {
    const api = installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(await within(await screen.findByRole("main")).findByRole("button", { name: "Importar datos" }));
    let dialog = await screen.findByRole("dialog", { name: "Importar datos" });
    await user.click(await within(dialog).findByRole("button", { name: "Data" }));
    await user.dblClick(await within(dialog).findByRole("button", { name: /ventas\.csv/ }));
    dialog = await screen.findByRole("dialog", { name: "Importar ventas.csv" });

    await user.selectOptions(within(dialog).getByLabelText("Separador"), "Otro…");
    const custom = within(dialog).getByLabelText("Separador personalizado");
    await user.type(custom, "a");
    expect(custom).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByRole("button", { name: "Importar" })).toBeDisabled();
    const preview = within(dialog).getByRole("region", { name: "Vista previa" });
    expect(within(preview).getByRole("status")).toHaveTextContent("Escribe un separador válido.");
    await user.clear(custom);
    await user.type(custom, "~");
    expect(custom).toHaveAttribute("aria-invalid", "false");
    await vi.waitFor(() => expect(api.calls.at(-1)?.body).toEqual({ path: "C:\\Data\\ventas.csv", sep: "~" }));
    await user.clear(custom);
    await user.type(custom, "\\t");
    await vi.waitFor(() => expect(api.calls.at(-1)?.body).toEqual({ path: "C:\\Data\\ventas.csv", sep: "\t" }));
    expect(within(dialog).getByRole("button", { name: "Importar" })).toBeEnabled();
  });

  it("offers the sheets of an Excel file and goes back to the file browser", async () => {
    const api = installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(await within(await screen.findByRole("main")).findByRole("button", { name: "Importar datos" }));
    let dialog = await screen.findByRole("dialog", { name: "Importar datos" });
    await user.click(await within(dialog).findByRole("button", { name: "Data" }));
    await user.dblClick(await within(dialog).findByRole("button", { name: /libro\.xlsx/ }));
    dialog = await screen.findByRole("dialog", { name: "Importar libro.xlsx" });
    expect(within(dialog).queryByLabelText("Separador")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Codificación")).not.toBeInTheDocument();
    expect(await within(dialog).findByText("El archivo completo: 2 filas · 2 columnas")).toBeInTheDocument();
    const sheet = within(dialog).getByLabelText("Hoja");
    expect(within(sheet).getAllByRole("option").map((option) => option.textContent)).toEqual(["Primera hoja", "Ventas", "Notas"]);
    await user.selectOptions(sheet, "Notas");
    expect(await within(dialog).findByRole("columnheader", { name: "nota" })).toBeInTheDocument();
    expect(within(dialog).getByText("El archivo completo: 1 fila · 1 columna")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Atrás" }));
    dialog = await screen.findByRole("dialog", { name: "Importar datos" });
    expect(await within(dialog).findByRole("button", { name: /libro\.xlsx/ })).toHaveAttribute("aria-pressed", "true");
    expect(api.calls.some((call) => call.url === "/api/datasets/import")).toBe(false);
  });

  it("shows why a file cannot be read in the preview", async () => {
    const api = installFakeApi({ project: makeProject("Ventas") });
    api.folders["C:\\Data"].files.push({ name: "malo.csv", path: "C:\\Data\\malo.csv", file_type: "csv", size: 10 });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(await within(await screen.findByRole("main")).findByRole("button", { name: "Importar datos" }));
    let dialog = await screen.findByRole("dialog", { name: "Importar datos" });
    await user.click(await within(dialog).findByRole("button", { name: "Data" }));
    await user.dblClick(await within(dialog).findByRole("button", { name: /malo\.csv/ }));
    dialog = await screen.findByRole("dialog", { name: "Importar malo.csv" });
    expect(await within(dialog).findByText("No se pudo leer el archivo: Error tokenizing data")).toBeInTheDocument();
  });

  it("shows column type, missing values and nulls in the table", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    renderAt("/m/data-cleaning");
    const table = await screen.findByRole("grid");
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
    const table = await screen.findByRole("grid");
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

  it("builds the toolbar menus from the Core registry, grouped by category", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    let menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("group").map((group) => group.firstChild?.textContent)).toEqual([
      "Selección", "Limpieza", "Estandarización", "Estructuración"]);
    const items = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toContain("Renombrar variables…");
    // catalog operations before the original ones; obsolete operations are not offered
    expect(items.indexOf("Renombrar variables…")).toBeLessThan(items.indexOf("Limpiar nombres de columnas (original)…"));
    expect(items.some((item) => item?.includes("obsoleta"))).toBe(false);
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Transformar" }));
    menu = await screen.findByRole("menu");
    const transform = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(transform).toEqual(["Crear variables con fórmulas…", "Clasificación condicional…"]);
    // integration (v0.3) and validation operations are not in any menu
    expect(screen.queryByText("Cruzar conjuntos de datos…")).not.toBeInTheDocument();
  });

  it("applies a step from a generated form, refreshes the table and lists the step", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renombrar variables…" }));
    const dialog = await screen.findByRole("dialog", { name: "Renombrar variables" });
    expect(dialog).toHaveTextContent("{nombre_actual: nombre_nuevo}"); // Core's translated help
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    expect(within(dialog).getByText("Obligatorio.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Clave 1")).toHaveFocus();

    await user.type(within(dialog).getByLabelText("Clave 1"), "amount");
    await user.type(within(dialog).getByLabelText("Valor 1"), "total");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const request = api.calls.find((call) => call.url === "/api/datasets/ds_1/steps");
    expect(request?.body).toEqual({ function: "rename_columns", kwargs: { mapping: { amount: "total" } } });
    expect(await within(screen.getByRole("grid")).findByText("total")).toBeInTheDocument();
    const steps = within(panel()).getByRole("list", { name: "Pasos" });
    expect(within(steps).getByText("Renombrar variables")).toBeInTheDocument();
    expect(within(steps).getByText("amount → total")).toBeInTheDocument();
    expect(screen.getByText("Sin guardar")).toBeInTheDocument();
  });

  it("keeps the dialog open and explains a failed step", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renombrar variables…" }));
    const dialog = await screen.findByRole("dialog", { name: "Renombrar variables" });
    await user.type(within(dialog).getByLabelText("Clave 1"), "amount");
    await user.type(within(dialog).getByLabelText("Valor 1"), "fail{Enter}");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("No se pudo aplicar la operación: Core said no");
  });

  it("previews the step on a sample while editing, without recording it", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renombrar variables…" }));
    const dialog = await screen.findByRole("dialog", { name: "Renombrar variables" });
    const preview = within(dialog).getByRole("region", { name: "Vista previa" });
    expect(preview).toHaveTextContent("Completa los parámetros obligatorios para ver la vista previa.");

    await user.type(within(dialog).getByLabelText("Clave 1"), "amount");
    await user.type(within(dialog).getByLabelText("Valor 1"), "total");
    const result = await within(preview).findByRole("region", { name: "Resultado de la vista previa" });
    expect(within(result).getByRole("columnheader", { name: /^total/ })).toBeInTheDocument();
    expect(within(result).getAllByRole("row")).toHaveLength(101);
    expect(preview).toHaveTextContent("Resultado en la muestra: 1000 filas · 2 columnas");
    expect(preview).toHaveTextContent("Aproximado: primeras 1000 de 12.480 filas");
    expect(preview).toHaveTextContent("Se muestran las primeras 100 filas del resultado.");
    expect(preview).not.toHaveTextContent("depende de todas las filas");

    // requests wait until typing settles: only the final parameters were previewed, and nothing was applied
    const previews = api.calls.filter((call) => call.url === "/api/datasets/ds_1/preview-step");
    expect(previews.map((call) => call.body)).toEqual([
      { function: "rename_columns", kwargs: { mapping: { amount: "total" } } },
    ]);
    expect(api.calls.some((call) => call.url === "/api/datasets/ds_1/steps")).toBe(false);
    expect(api.project?.manifest.datasets[0].steps).toEqual([]);

    // an invalid form hides the previous result instead of showing it as current
    await user.clear(within(dialog).getByLabelText("Clave 1"));
    expect(preview).toHaveTextContent("Completa los parámetros obligatorios para ver la vista previa.");
    expect(within(preview).queryByRole("table")).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Clave 1"), "amount");
    await user.clear(within(dialog).getByLabelText("Valor 1"));
    await user.type(within(dialog).getByLabelText("Valor 1"), "fail");
    expect(await within(preview).findByText("No se puede calcular la vista previa: Core said no")).toBeInTheDocument();
  });

  it("never shows a late answer for parameters that changed, and cancels its request", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const fake = globalThis.fetch as unknown as (input: string, init?: RequestInit) => Promise<Response>;
    let releaseFirst = () => {};
    let firstSignal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const answer = fake(input, init);
        if (input.endsWith("/preview-step") && String(init?.body).includes('"slow"')) {
          firstSignal = init?.signal ?? undefined;
          await new Promise<void>((resolve) => (releaseFirst = resolve));
        }
        return answer;
      }),
    );
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renombrar variables…" }));
    const dialog = await screen.findByRole("dialog", { name: "Renombrar variables" });
    const preview = within(dialog).getByRole("region", { name: "Vista previa" });

    await user.type(within(dialog).getByLabelText("Clave 1"), "amount");
    await user.type(within(dialog).getByLabelText("Valor 1"), "slow");
    await vi.waitFor(() => expect(firstSignal).toBeDefined());
    await user.clear(within(dialog).getByLabelText("Valor 1"));
    await user.type(within(dialog).getByLabelText("Valor 1"), "fast");
    expect(await within(preview).findByRole("columnheader", { name: /^fast/ })).toBeInTheDocument();
    expect(firstSignal?.aborted).toBe(true);

    releaseFirst();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(preview).queryByRole("columnheader", { name: /^slow/ })).not.toBeInTheDocument();
    expect(within(preview).getByRole("columnheader", { name: /^fast/ })).toBeInTheDocument();
  });

  it("warns that a preview is approximate when the operation depends on all rows", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Ordenar observaciones…" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: "amount" }));
    const preview = within(dialog).getByRole("region", { name: "Vista previa" });
    expect(await within(preview).findByText(/depende de todas las filas/)).toBeInTheDocument();
    expect(preview).toHaveTextContent("Aproximado: primeras 1000 de 12.480 filas");
  });

  it("validates numbers, columns and booleans and sends only the values that differ from Core's defaults", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Homologar identificadores…" }));
    const dialog = await screen.findByRole("dialog", { name: "Homologar identificadores" });
    expect(within(dialog).getByLabelText(/^case/)).toHaveValue("upper");
    expect(within(dialog).getByRole("checkbox", { name: "strip" })).toBeChecked();
    const zfill = within(dialog).getByLabelText(/^zfill/);
    await user.type(zfill, "0");
    expect(within(dialog).getByText("Debe ser como mínimo 1.")).toBeInTheDocument();
    expect(zfill).toHaveAttribute("aria-invalid", "true");
    await user.clear(zfill);
    await user.type(zfill, "10");
    await user.click(within(dialog).getByRole("checkbox", { name: "order_id" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "strip" }));
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Eliminar filas vacías (original)…" }));
    const rows = await screen.findByRole("dialog", { name: "Eliminar filas vacías (original)" });
    const threshold = within(rows).getByLabelText(/^threshold/);
    expect(threshold).toHaveValue(0.9);
    await user.clear(threshold);
    await user.type(threshold, "0.5");
    await user.click(within(rows).getByRole("button", { name: "Aplicar paso" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const bodies = api.calls.filter((call) => call.url === "/api/datasets/ds_1/steps").map((call) => call.body);
    expect(bodies).toEqual([
      { function: "normalize_keys", kwargs: { columns: ["order_id"], strip: false, zfill: 10 } },
      { function: "remove_empty_rows", kwargs: { threshold: 0.5 } },
    ]);
    const steps = within(panel()).getByRole("list", { name: "Pasos" });
    expect(within(steps).getByText("columns: order_id · strip: false · zfill: 10")).toBeInTheDocument();
  });

  it("edits ordered lists and conditions as text or JSON", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    await user.click(screen.getByRole("button", { name: "Transformar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Clasificación condicional…" }));
    const dialog = await screen.findByRole("dialog", { name: "Clasificación condicional" });
    await user.type(within(dialog).getByLabelText(/^alias/), "riesgo");
    await user.click(within(dialog).getByLabelText("Elemento 1"));
    await user.paste('{"when": "amount < 10", "then": "alto"}');
    await user.click(within(dialog).getByRole("button", { name: "Añadir elemento" }));
    await user.click(within(dialog).getByLabelText("Elemento 2"));
    await user.paste('{"when": "amount >= 10", "then": "bajo"}');
    await user.click(within(dialog).getByRole("button", { name: "Subir elemento 2" }));
    await user.type(within(dialog).getByLabelText(/^default/), "medio");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    expect(api.calls.find((call) => call.url === "/api/datasets/ds_1/steps")?.body).toEqual({
      function: "case_when",
      kwargs: {
        alias: "riesgo",
        rules: [{ when: "amount >= 10", then: "bajo" }, { when: "amount < 10", then: "alto" }],
        default: "medio",
      },
    });
  });

  const twoSteps = () =>
    makeProjectWithDataset("Ventas", [
      { id: "st_1", enabled: true, function: "rename_columns", args: [], kwargs: { mapping: { amount: "total" } } },
      { id: "st_2", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
    ]);
  const stepItems = () => within(within(panel()).getByRole("list", { name: "Pasos" })).getAllByRole("listitem");

  it("shows an earlier step read-only and goes back to the end", async () => {
    const api = installFakeApi({ project: twoSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    const steps = within(panel()).getByRole("list", { name: "Pasos" });
    expect(within(steps).getByRole("button", { name: /^Eliminar filas vacías/ })).toHaveAttribute("aria-current", "step");
    expect(screen.queryByText(/^Viendo/)).not.toBeInTheDocument();

    await user.click(within(steps).getByRole("button", { name: /^Renombrar variables/ }));
    expect(await screen.findByText("Viendo paso 1 de 2")).toBeInTheDocument();
    expect(await screen.findByText(/^13\.480 filas/)).toBeInTheDocument();
    expect(api.calls.some((call) => call.url === "/api/datasets/ds_1/preview?limit=200&at=1")).toBe(true);
    expect(within(steps).getByRole("button", { name: /^Renombrar variables/ })).toHaveAttribute("aria-current", "step");
    expect(statusBar()).toHaveTextContent("13.480");
    // no undo / redo; operations start from this state (GUI 0.3: insert, replace the later steps or branch)
    expect(screen.getByRole("button", { name: "Limpiar" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Transformar" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" })).toBeDisabled();
    await user.keyboard("{Control>}z{/Control}");
    expect(api.calls.some((call) => call.url.endsWith("/undo"))).toBe(false);

    await user.click(within(steps).getByRole("button", { name: /^Origen/ }));
    expect(await screen.findByText("Viendo el origen (paso 0 de 2)")).toBeInTheDocument();
    expect(await screen.findByText(/^14\.480 filas/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Volver al final" }));
    expect(await screen.findByText(/^12\.480 filas/)).toBeInTheDocument();
    expect(screen.queryByText(/^Viendo/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Limpiar" })).toBeEnabled();
    expect(within(steps).getByRole("button", { name: /^Eliminar filas vacías/ })).toHaveAttribute("aria-current", "step");
    expect(api.project?.dirty).toBe(false); // viewing changes nothing
  });

  it("undoes and redoes steps from the toolbar and the keyboard", async () => {
    const api = installFakeApi({ project: twoSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    const undo = screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" });
    const redo = screen.getByRole("button", { name: "Rehacer (Ctrl+Y)" });
    expect(redo).toBeDisabled();
    expect(stepItems()).toHaveLength(3);

    await user.click(undo);
    await vi.waitFor(() => expect(stepItems()).toHaveLength(2));
    expect(screen.getByText("Sin guardar")).toBeInTheDocument();
    expect(redo).toBeEnabled();

    await user.keyboard("{Control>}z{/Control}");
    await vi.waitFor(() => expect(stepItems()).toHaveLength(1));
    expect(undo).toBeDisabled();

    await user.keyboard("{Control>}y{/Control}");
    await vi.waitFor(() => expect(stepItems()).toHaveLength(2));
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    await vi.waitFor(() => expect(stepItems()).toHaveLength(3));
    expect(redo).toBeDisabled();
    expect(api.project?.manifest.datasets[0].steps.map((step) => step.id)).toEqual(["st_1", "st_2"]);
    // tables are fetched again after each change
    expect(api.calls.filter((call) => call.url === "/api/datasets/ds_1/preview?limit=200").length).toBeGreaterThan(3);

    // inside a dialog Ctrl+Z belongs to the text field
    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Renombrar variables…" }));
    const dialog = await screen.findByRole("dialog", { name: "Renombrar variables" });
    await user.type(within(dialog).getByLabelText("Clave 1"), "amount");
    await user.keyboard("{Control>}z{/Control}");
    expect(api.calls.filter((call) => call.url.endsWith("/undo"))).toHaveLength(2);
  });

  it("drops undone steps when a new step is applied", async () => {
    installFakeApi({ project: twoSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" }));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Rehacer (Ctrl+Y)" })).toBeEnabled());

    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Eliminar filas vacías (original)…" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Rehacer (Ctrl+Y)" })).toBeDisabled();
  });

  it("explains a missing source file with its path", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas") });
    renderAt("/m/data-cleaning");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No se encuentra el archivo de origen del dataset.");
    expect(alert).toHaveTextContent("C:\\Data\\moved.csv");
    expect(screen.getByRole("button", { name: "Limpiar" })).toBeDisabled();
  });

  it("reads the file that is chosen in the place of the missing one", async () => {
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas") });
    api.folders["C:\\Data"] = {
      ...api.folders.default, path: "C:\\Data", entries: [],
      files: [{ name: "ventas.csv", path: "C:\\Data\\ventas.csv", file_type: "csv", size: 100 }],
    };
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(await screen.findByRole("button", { name: "Elegir un archivo…" }));
    const dialog = await screen.findByRole("dialog", { name: "Elegir el archivo de ventas" });
    const path = within(dialog).getByRole("textbox", { name: "Ruta" });
    await vi.waitFor(() => expect(path).not.toHaveValue(""));
    await user.clear(path);
    await user.type(path, "C:\\Data{Enter}");
    await user.click(await within(dialog).findByRole("button", { name: /ventas\.csv/ }));
    await user.click(within(dialog).getByRole("button", { name: "Usar este archivo" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("grid")).toBeInTheDocument();
    expect(api.calls.find((call) => call.url.endsWith("/source-file"))?.body).toEqual({ path: "C:\\Data\\ventas.csv" });
  });

  it("removes a dataset from the project after confirming", async () => {
    installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    await user.click(within(panel()).getByRole("button", { name: "Quitar «ventas» del proyecto" }));
    const dialog = await screen.findByRole("dialog", { name: "Quitar dataset" });
    expect(dialog).toHaveTextContent("El archivo de datos no se borra.");
    await user.click(within(dialog).getByRole("button", { name: "Quitar del proyecto" }));
    expect(await screen.findByText("Todavía no hay datos")).toBeInTheDocument();
    expect(within(statusBar()).getByText("Filas: —")).toBeInTheDocument();
  });
});
