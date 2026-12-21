import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { clampSelection, moveSelection, rectOf, single } from "./gridSelection";
import { useHistoryView } from "../../workspace/historyView";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useHistoryView.setState({ view: null });
});

afterEach(() => vi.unstubAllGlobals());

describe("gridSelection", () => {
  const sel = single({ row: 5, col: 1 });
  const move = (key: string, shift = false, ctrl = false, from = sel) =>
    moveSelection(from, key, { shift, ctrl }, 100, 3, 10);

  it("moves the active cell and keeps it in the grid", () => {
    expect(move("ArrowDown")).toEqual(single({ row: 6, col: 1 }));
    expect(move("ArrowLeft", false, false, single({ row: 0, col: 0 }))).toEqual(single({ row: 0, col: 0 }));
    expect(move("ArrowRight", false, true)).toEqual(single({ row: 5, col: 2 }));
    expect(move("ArrowUp", false, true)).toEqual(single({ row: 0, col: 1 }));
    expect(move("End", false, true)).toEqual(single({ row: 99, col: 2 }));
    expect(move("Home")).toEqual(single({ row: 5, col: 0 }));
    expect(move("PageDown")).toEqual(single({ row: 15, col: 1 }));
    expect(move("PageUp")).toEqual(single({ row: 0, col: 1 }));
    expect(move("Tab")).toBeNull();
  });

  it("extends with Shift from the opposite corner", () => {
    const wide = move("ArrowRight", true)!;
    expect(wide).toEqual({ anchor: { row: 5, col: 1 }, focus: { row: 5, col: 2 } });
    const tall = move("ArrowDown", true, true, wide)!;
    expect(rectOf(tall)).toEqual({ top: 5, bottom: 99, left: 1, right: 2 });
    // without Shift the selection collapses to the moved active cell
    expect(move("ArrowUp", false, false, tall)).toEqual(single({ row: 4, col: 1 }));
  });

  it("clamps a selection to a smaller grid", () => {
    const big = { anchor: { row: 50, col: 2 }, focus: { row: 90, col: 0 } };
    expect(clampSelection(big, 60, 2)).toEqual({ anchor: { row: 50, col: 1 }, focus: { row: 59, col: 0 } });
    expect(clampSelection(big, 0, 2)).toBeNull();
    expect(clampSelection(sel, 100, 3)).toBe(sel);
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
  within(grid).getAllByRole("row")[row + 1].querySelectorAll<HTMLElement>('[role="gridcell"]')[col];
const selected = (grid: HTMLElement) =>
  within(grid)
    .getAllByRole("gridcell")
    .filter((item) => item.getAttribute("aria-selected") === "true")
    .map((item) => `${item.dataset.row},${item.dataset.col}`);
const copies = (api: ReturnType<typeof installFakeApi>) => api.calls.filter((call) => call.url.includes("/copy?"));

describe("Data grid selection", () => {
  it("selects a cell with a click and a rectangle with Shift + click", async () => {
    const { user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 0, 0));
    expect(grid).toHaveFocus();
    expect(selected(grid)).toEqual(["0,0"]);
    expect(grid).toHaveAttribute("aria-activedescendant", cell(grid, 0, 0).id);
    expect(screen.getByText("Fila 1 · order_id")).toBeInTheDocument();

    await user.keyboard("{Shift>}");
    await user.click(cell(grid, 2, 1));
    await user.keyboard("{/Shift}");
    expect(selected(grid)).toEqual(["0,0", "0,1", "1,0", "1,1", "2,0", "2,1"]);
    expect(screen.getByText("3 × 2 (6 celdas)")).toBeInTheDocument();
    // the active cell stays where the selection started
    expect(grid).toHaveAttribute("aria-activedescendant", cell(grid, 0, 0).id);
  });

  it("moves and extends with the keyboard", async () => {
    const { user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    act(() => grid.focus()); // keyboard users reach it with Tab after the toolbar
    expect(grid).toHaveFocus();
    expect(selected(grid)).toEqual(["0,0"]); // focusing the grid selects the first cell
    await user.keyboard("{ArrowDown}{ArrowRight}");
    expect(selected(grid)).toEqual(["1,1"]);
    await user.keyboard("{Shift>}{ArrowRight}{ArrowDown}{/Shift}");
    expect(selected(grid)).toEqual(["1,1", "1,2", "2,1", "2,2"]);
    await user.keyboard("{Escape}");
    expect(selected(grid)).toEqual(["1,1"]);
    await user.keyboard("{Control>}{End}{/Control}");
    expect(screen.getByText("Fila 12.480 · client")).toBeInTheDocument();
    // scrolled so the last row sits at the bottom (600 px viewport, 64 px header, 28 px rows); jsdom does not
    // fire the scroll event a browser fires
    const scroller = screen.getByRole("region", { name: /12\.480 filas/ });
    expect(scroller.scrollTop).toBe(64 + 12480 * 28 - 600);
    fireEvent.scroll(scroller);
    await vi.waitFor(() => expect(grid.querySelector('[data-row="12479"][data-col="2"]')).not.toBeNull());
    const lastCell = grid.querySelector<HTMLElement>('[data-row="12479"][data-col="2"]');
    expect(lastCell).toHaveAttribute("aria-selected", "true");
    expect(grid).toHaveAttribute("aria-activedescendant", lastCell!.id);
    await user.keyboard("{Control>}{Home}{/Control}");
    expect(screen.getByText("Fila 1 · order_id")).toBeInTheDocument();
    await user.keyboard("{Control>}a{/Control}");
    expect(screen.getByText("12.480 × 3 (37.440 celdas)")).toBeInTheDocument();
  });

  it("selects whole columns and rows from their headers", async () => {
    const { user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(within(grid).getByRole("columnheader", { name: /^amount/ }));
    expect(screen.getByText("12.480 × 1 (12.480 celdas)")).toBeInTheDocument();
    expect(within(grid).getByRole("columnheader", { name: /^amount/ })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Shift>}");
    await user.click(within(grid).getByRole("columnheader", { name: /^client/ }));
    await user.keyboard("{/Shift}");
    expect(screen.getByText("12.480 × 2 (24.960 celdas)")).toBeInTheDocument();

    await user.click(within(grid).getByRole("rowheader", { name: "2" }));
    expect(selected(grid)).toEqual(["1,0", "1,1", "1,2"]);
    expect(within(grid).getByRole("rowheader", { name: "2" })).toHaveAttribute("aria-selected", "true");
  });

  it("copies the selection as TSV, with the column names on Ctrl+Shift+C", async () => {
    const { api, user } = setup();
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 0, 0));
    await user.keyboard("{Shift>}{ArrowDown}{ArrowRight}{/Shift}");
    await user.keyboard("{Control>}c{/Control}");
    expect(await screen.findByText("Copiadas 4 celdas al portapapeles")).toBeInTheDocument();
    expect(copies(api).at(-1)?.url).toBe("/api/datasets/ds_1/copy?offset=0&limit=2&columns=0,1");
    expect(await navigator.clipboard.readText()).toBe("1\t10.5\n2\t21");

    await user.keyboard("{Control>}{Shift>}c{/Shift}{/Control}");
    expect(await screen.findByText("Copiadas 4 celdas con sus encabezados")).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe("order_id\tamount\n1\t10.5\n2\t21");
  });

  it("copies a whole column, rows not loaded included, and from a viewed state", async () => {
    const project = makeProjectWithDataset("Ventas", [
      { id: "st_1", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
      { id: "st_2", enabled: true, function: "sort_rows", args: [], kwargs: { by: ["order_id"] } },
    ]);
    const api = installFakeApi({ project, previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    let grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(within(grid).getByRole("columnheader", { name: /^order_id/ }));
    await user.keyboard("{Control>}c{/Control}");
    expect(await screen.findByText("Copiadas 12.480 celdas al portapapeles")).toBeInTheDocument();
    expect(copies(api).at(-1)?.url).toBe("/api/datasets/ds_1/copy?offset=0&limit=12480&columns=0");
    expect((await navigator.clipboard.readText()).split("\n")).toHaveLength(12480);

    const steps = within(screen.getByRole("complementary", { name: "Espacio de trabajo" })).getByRole("list", { name: "Pasos" });
    await user.click(within(steps).getByRole("button", { name: /^Eliminar filas vacías/ }));
    await screen.findByText("Viendo paso 1 de 2");
    grid = await screen.findByRole("grid", { name: /13\.480 filas/ });
    await user.click(cell(grid, 0, 1));
    await user.keyboard("{Control>}c{/Control}");
    await screen.findByText("Copiada 1 celda al portapapeles");
    expect(copies(api).at(-1)?.url).toBe("/api/datasets/ds_1/copy?offset=0&limit=1&columns=1&at=1");
  });

  it("refuses a selection too large to copy without asking the backend", async () => {
    const preview = { ...makePreview("ds_1"), total_rows: 600_000 };
    const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), previews: { ds_1: preview } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    const grid = await screen.findByRole("grid", { name: /filas/ });
    await user.click(cell(grid, 0, 0));
    await user.keyboard("{Control>}a{/Control}{Control>}c{/Control}");
    expect(await screen.findByText(/demasiado grande para copiarla/)).toBeInTheDocument();
    expect(copies(api)).toHaveLength(0);
  });
});
