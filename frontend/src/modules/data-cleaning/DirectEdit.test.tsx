import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { editText } from "../../ui/cellText";
import { useWorkspaceDialogs } from "../../workspace/store";
import { dtypeCategory, equalsCondition, invalidReason } from "./cellText";
import { useHistoryView } from "../../workspace/historyView";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useHistoryView.setState({ view: null });
});

afterEach(() => vi.unstubAllGlobals());

describe("cellText", () => {
  it("maps dtypes to the Core categories", () => {
    expect(["int64", "Int64", "UInt8", "float64", "Float32", "bool", "Boolean", "datetime64[ns]", "Date",
      "Datetime(time_unit='us', time_zone=None)", "category", "Categorical", "str", "object", "String"]
      .map(dtypeCategory)).toEqual(["integer", "integer", "integer", "float", "float", "boolean", "boolean",
      "datetime", "datetime", "datetime", "category", "category", "text", "text", "text"]);
  });

  it("shows values as the user types them", () => {
    expect([null, undefined, true, 10.5, 7, "Ana", "2024-01-31T00:00:00.000", "2024-02-01T10:30:15.500",
      "2024-02-01T10:30:00.000"].map(editText)).toEqual(["", "", "true", "10.5", "7", "Ana", "2024-01-31",
      "2024-02-01 10:30:15.5", "2024-02-01 10:30:00"]);
  });

  it("checks text like Core", () => {
    const ok = (text: string, category: Parameters<typeof invalidReason>[1]) => invalidReason(text, category) === null;
    expect(["7", " -3 ", "7.0", "1e3", ""].every((text) => ok(text, "integer"))).toBe(true);
    expect(["7.5", "abc", "0x10"].some((text) => ok(text, "integer"))).toBe(false);
    expect(["2.25", ".5", "-1e-3", "nan", "  "].every((text) => ok(text, "float"))).toBe(true);
    expect(["3,5", "x", "Infinity"].some((text) => ok(text, "float"))).toBe(false);
    expect(["yes", "FALSE", "0", "sí"].every((text) => ok(text, "boolean"))).toBe(true);
    expect(ok("maybe", "boolean")).toBe(false);
    expect(["2024-02-29", "2024-03-01 08:00", "2024-03-01T08:00:30.5"].every((text) => ok(text, "datetime"))).toBe(true);
    expect(["31/01/2024", "2023-02-29", "2024-01-01 25:00"].some((text) => ok(text, "datetime"))).toBe(false);
    expect(ok("anything", "text")).toBe(true);
  });

  it("builds equality conditions in the expression language", () => {
    expect(equalsCondition("amount", 10.5, "float")).toBe("amount == 10.5");
    expect(equalsCondition("Client Name", "O'Hara", "text")).toBe("`Client Name` == 'O\\'Hara'");
    expect(equalsCondition("paid", true, "boolean")).toBe("paid == True");
    expect(equalsCondition("x", null, "float")).toBe("is_null(x)");
    expect(equalsCondition("d", "2024-01-31T00:00:00.000", "datetime")).toBe("d == date('2024-01-31')");
    expect(equalsCondition("d", "2024-02-01T10:30:00.000", "datetime")).toBe("d == date('2024-02-01T10:30:00')");
  });
});

const setup = () => {
  const api = installFakeApi({
    project: makeProjectWithDataset("Ventas"),
    previews: { ds_1: makePreview("ds_1", ["order_id", "amount", "client"]) },
  });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  return { api, user };
};

const cell = (grid: HTMLElement, row: number, col: number) =>
  grid.querySelector<HTMLElement>(`[role="gridcell"][data-row="${row}"][data-col="${col}"]`)!;
const edits = (api: ReturnType<typeof installFakeApi>) =>
  api.calls.filter((call) => call.url.includes("/edit-cells")).map((call) => call.body);

describe("Direct editing", () => {
  it("edits a cell by typing and saves with Enter", async () => {
    const { api, user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    expect(grid).not.toHaveAttribute("aria-readonly");
    await user.click(cell(grid, 0, 0));
    await user.keyboard("7");
    const editor = screen.getByRole("textbox", { name: "Editar fila 1 · order_id" });
    expect(editor).toHaveFocus();
    expect(editor).toHaveValue("7");
    await user.keyboard("2{Enter}");
    expect(screen.queryByRole("textbox", { name: /Editar fila/ })).not.toBeInTheDocument();
    expect(grid).toHaveFocus();
    expect(screen.getByText("Fila 2 · order_id")).toBeInTheDocument(); // Enter moves down
    await vi.waitFor(() => expect(edits(api)).toEqual([{ row: 0, column: 0, mode: "edit", text: "72" }]));
    // the step panel shows the edit step
    expect(await screen.findByText("1 celda · order_id")).toBeInTheDocument();
  });

  it("checks the column type before saving", async () => {
    const { api, user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 1, 0));
    await user.keyboard("x{Enter}");
    const editor = screen.getByRole("textbox", { name: "Editar fila 2 · order_id" });
    expect(editor).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("no es un número entero");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: /Editar fila/ })).not.toBeInTheDocument();
    expect(grid).toHaveFocus();
    expect(edits(api)).toEqual([]);
  });

  it("opens the current value with F2 or a double click; Tab saves and moves right", async () => {
    const { api, user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 0, 1));
    await user.keyboard("{F2}");
    expect(screen.getByRole("textbox", { name: "Editar fila 1 · amount" })).toHaveValue("125000.5");
    await user.keyboard("{Tab}"); // unchanged: nothing is sent
    expect(screen.getByText("Fila 1 · client")).toBeInTheDocument();
    expect(edits(api)).toEqual([]);
    await user.dblClick(cell(grid, 1, 1));
    const editor = screen.getByRole("textbox", { name: "Editar fila 2 · amount" });
    expect(editor).toHaveValue(""); // null
    await user.clear(editor);
    await user.type(editor, "3,5{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("usa el punto como separador decimal");
    await user.clear(editor);
    await user.type(editor, "3.5{Tab}");
    await vi.waitFor(() => expect(edits(api)).toEqual([{ row: 1, column: 1, mode: "edit", text: "3.5" }]));
  });

  it("empties the selection with Delete", async () => {
    const { api, user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 0, 1));
    await user.keyboard("{Shift>}{ArrowDown}{ArrowRight}{/Shift}{Delete}");
    await vi.waitFor(() =>
      expect(edits(api)).toEqual([{ row: 0, column: 1, height: 2, width: 2, mode: "clear" }]),
    );
    expect(await screen.findByText("Vaciadas 4 celdas")).toBeInTheDocument();
  });

  it("pastes tab-separated text from the top-left cell of the selection", async () => {
    const { api, user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 2, 0));
    fireEvent.paste(grid, { clipboardData: { getData: () => "1\t2\r\n3\t4\r\n" } });
    await vi.waitFor(() =>
      expect(edits(api)).toEqual([{ row: 2, column: 0, height: 1, width: 1, mode: "paste", text: "1\t2\r\n3\t4\r\n" }]),
    );
    expect(await screen.findByText("Pegado")).toBeInTheDocument();
  });

  it("explains a rejected paste", async () => {
    const { user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 0, 0));
    fireEvent.paste(grid, { clipboardData: { getData: () => "bad" } });
    expect(
      await screen.findByText("Fila 1, order_id: «bad» no es un número entero (y 2 valores más). No se cambió nada."),
    ).toBeInTheDocument();
    fireEvent.paste(grid, { clipboardData: { getData: () => "big" } });
    expect(await screen.findByText(/El bloque pegado tiene 3 × 2 celdas y desde la celda seleccionada solo caben 1 × 2/))
      .toBeInTheDocument();
  });

  it("is read-only while an earlier state is viewed", async () => {
    const api = installFakeApi({
      project: makeProjectWithDataset("Ventas", [
        { id: "st_1", enabled: true, function: "rename_columns", args: [], kwargs: { mapping: { a: "b" } } },
        { id: "st_2", enabled: true, function: "sort_rows", args: [], kwargs: { by: ["order_id"] } },
      ]),
      previews: { ds_1: makePreview("ds_1", ["order_id", "amount", "client"]) },
    });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid", { name: /filas/ });
    const panel = screen.getByRole("complementary", { name: "Espacio de trabajo" });
    await user.click(within(within(panel).getByRole("list", { name: "Pasos" })).getByRole("button", { name: /^Renombrar variables/ }));
    expect(await screen.findByText("Viendo paso 1 de 2")).toBeInTheDocument();
    const grid = await screen.findByRole("grid", { name: /13\.480 filas/ });
    expect(grid).toHaveAttribute("aria-readonly", "true");
    await user.click(cell(grid, 0, 0));
    await user.keyboard("7{Enter}{Delete}");
    expect(screen.queryByRole("textbox", { name: /Editar fila/ })).not.toBeInTheDocument();
    fireEvent.paste(grid, { clipboardData: { getData: () => "1" } });
    expect(await screen.findByText(/Este estado es de solo lectura/)).toBeInTheDocument();
    expect(api.calls.filter((call) => call.url.includes("/edit-cells"))).toEqual([]);
  });
});

describe("Context menus", () => {
  it("opens a filter filled with the clicked value", async () => {
    const { user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    fireEvent.contextMenu(cell(grid, 0, 1));
    expect(screen.getByText("Fila 1 · amount")).toBeInTheDocument(); // the clicked cell is selected
    const menu = await screen.findByRole("menu", { name: "Acciones de la tabla" });
    expect(within(menu).getByText("amount = 125000.5")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Reemplazar este valor…" })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Eliminar las filas con este valor…" }));
    const dialog = await screen.findByRole("dialog", { name: "Filtrar observaciones" });
    expect(within(dialog).getByDisplayValue("amount == 125000.5")).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox")).not.toBeChecked(); // keep = false
  });

  it("offers column operations on a header, for every selected column", async () => {
    const { user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(within(grid).getByRole("columnheader", { name: /^order_id/ }));
    await user.keyboard("{Shift>}");
    await user.click(within(grid).getByRole("columnheader", { name: /^amount/ }));
    await user.keyboard("{/Shift}");
    fireEvent.contextMenu(within(grid).getByRole("columnheader", { name: /^amount/ }));
    const menu = await screen.findByRole("menu", { name: "Acciones de la tabla" });
    expect(within(menu).getByText("2 columnas")).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Renombrar…" }));
    const dialog = await screen.findByRole("dialog", { name: "Renombrar variables" });
    expect(within(dialog).getAllByDisplayValue("order_id")).toHaveLength(2); // current and new name
    expect(within(dialog).getAllByDisplayValue("amount")).toHaveLength(2);
  });

  it("copies, edits and empties from the menu; Shift+F10 opens it at the active cell", async () => {
    const { api, user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 1, 1));
    await user.keyboard("{Shift>}{F10}{/Shift}");
    let menu = await screen.findByRole("menu", { name: "Acciones de la tabla" });
    expect(within(menu).getByText("amount = null")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Rellenar valores faltantes/ })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: /Editar celda/ }));
    expect(screen.getByRole("textbox", { name: "Editar fila 2 · amount" })).toHaveValue("");
    await user.keyboard("{Escape}");
    fireEvent.contextMenu(cell(grid, 0, 0));
    menu = await screen.findByRole("menu", { name: "Acciones de la tabla" });
    await user.click(within(menu).getByRole("menuitem", { name: /Vaciar celdas/ }));
    await vi.waitFor(() =>
      expect(edits(api)).toEqual([{ row: 0, column: 0, height: 1, width: 1, mode: "clear" }]),
    );
  });

  it("only offers copying while a step fails", async () => {
    const api = installFakeApi({
      project: makeProjectWithDataset("Ventas", [
        { id: "st_1", enabled: true, function: "rename_columns", args: [], kwargs: { mapping: { a: "b" } } },
      ]),
      previews: { ds_1: makePreview("ds_1", ["order_id", "amount", "client"]) },
      issues: { ds_1: { index: 0, function: "rename_columns", message: "Columns not found: ['a']" } },
    });
    renderAt("/m/data-cleaning");
    const grid = await screen.findByRole("grid", { name: /filas/ });
    expect(grid).toHaveAttribute("aria-readonly", "true");
    act(() => grid.focus());
    fireEvent.contextMenu(cell(grid, 0, 0));
    const menu = await screen.findByRole("menu", { name: "Acciones de la tabla" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "CopiarCtrl+C", "Copiar con encabezadosCtrl+Shift+C",
    ]);
    expect(api.calls.filter((call) => call.url.includes("/edit-cells"))).toEqual([]);
  });
});
