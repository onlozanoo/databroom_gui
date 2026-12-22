import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import {
  chooseRows, clampSelection, countRows, hasRow, moveSelection, rowsOf, selectRows, withoutRows, withRows, type RowRange,
} from "./gridSelection";
import { useHistoryView } from "../../workspace/historyView";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useHistoryView.setState({ view: null });
});

afterEach(() => vi.unstubAllGlobals());

describe("rows that are not together", () => {
  const apart: RowRange[] = [[1, 2], [5, 5]];

  it("adds and takes out rows, joining the ones that touch", () => {
    expect(withRows([], 4, 2)).toEqual([[2, 4]]);
    expect(withRows(apart, 8, 9)).toEqual([[1, 2], [5, 5], [8, 9]]);
    expect(withRows(apart, 3, 4)).toEqual([[1, 5]]);
    expect(withRows(apart, 0, 9)).toEqual([[0, 9]]);
    expect(withoutRows([[1, 5]], 3, 3)).toEqual([[1, 2], [4, 5]]);
    expect(withoutRows(apart, 2, 5)).toEqual([[1, 1]]);
    expect(withoutRows(apart, 0, 9)).toEqual([]);
    expect(countRows(apart)).toBe(3);
    expect([0, 1, 2, 3, 5].map((row) => hasRow(apart, row))).toEqual([false, true, true, false, true]);
  });

  it("is a rectangle again when they are together", () => {
    expect(chooseRows([[2, 4]], 2, 3)).toEqual(selectRows(2, 4, 3));
    expect(chooseRows([[2, 4]], 4, 3)).toEqual(selectRows(4, 2, 3));
    const chosen = chooseRows(apart, 5, 3);
    expect(chosen).toEqual({ ...selectRows(5, 5, 3), rows: apart });
    expect(rowsOf(chosen)).toEqual(apart);
    // the active cell is always in one of them
    expect(chooseRows(apart, 3, 3).anchor.row).toBe(2);
    expect(chooseRows(apart, 0, 3).anchor.row).toBe(1);
    // moving leaves them
    expect(moveSelection(chosen, "ArrowUp", { shift: false, ctrl: false }, 9, 3, 5)?.rows).toBeUndefined();
  });

  it("stays inside a table that is shorter now", () => {
    const chosen = chooseRows([[1, 2], [5, 9]], 5, 3);
    expect(clampSelection(chosen, 10, 3)).toBe(chosen);
    expect(clampSelection(chosen, 7, 3)?.rows).toEqual([[1, 2], [5, 6]]);
    expect(clampSelection(chosen, 4, 3)).toEqual(selectRows(1, 2, 3));
    expect(clampSelection(chosen, 1, 3)).toBeNull();
  });
});

const setup = (steps?: Parameters<typeof makeProjectWithDataset>[1]) => {
  const api = installFakeApi({
    project: makeProjectWithDataset("Ventas", steps),
    previews: { ds_1: makePreview("ds_1", ["order_id", "amount", "client"]) },
  });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  return { api, user };
};

const findGrid = () => screen.findByRole("grid", { name: /filas/ });
const rowHeader = (grid: HTMLElement, row: number) => grid.querySelector<HTMLElement>(`tbody th[data-row="${row}"]`)!;
const cellAt = (grid: HTMLElement, row: number, col: number) =>
  grid.querySelector<HTMLElement>(`td[data-row="${row}"][data-col="${col}"]`)!;
const chosenRows = (grid: HTMLElement) =>
  [...grid.querySelectorAll<HTMLElement>('tbody th[aria-selected="true"]')].map((item) => Number(item.dataset.row));
const removals = (api: ReturnType<typeof installFakeApi>) =>
  api.calls.filter((call) => call.url.endsWith("/remove-rows")).map((call) => call.body);

async function ctrlClick(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
  await user.keyboard("{Control>}");
  await user.click(element);
  await user.keyboard("{/Control}");
}

describe("Removing rows in the table", () => {
  it("chooses rows one by one with Ctrl and removes them from the menu", async () => {
    const { api, user } = setup();
    const grid = await findGrid();
    await user.click(rowHeader(grid, 1));
    await ctrlClick(user, rowHeader(grid, 4));
    await ctrlClick(user, rowHeader(grid, 5));
    await ctrlClick(user, rowHeader(grid, 7));
    expect(chosenRows(grid)).toEqual([1, 4, 5, 7]);
    expect(cellAt(grid, 5, 2)).toHaveAttribute("aria-selected", "true");
    expect(cellAt(grid, 6, 2)).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("4 filas seleccionadas")).toBeInTheDocument();
    await ctrlClick(user, rowHeader(grid, 7)); // taken out again
    expect(chosenRows(grid)).toEqual([1, 4, 5]);

    // the menu opened inside them keeps them
    await user.pointer({ keys: "[MouseRight]", target: rowHeader(grid, 4) });
    const menu = await screen.findByRole("menu");
    expect(chosenRows(grid)).toEqual([1, 4, 5]);
    expect(within(menu).getByText(/^Las filas seleccionadas no están juntas/)).toBeInTheDocument();
    for (const name of [/^Copiar/, /^Pegar/, /^Vaciar celdas/]) {
      for (const item of within(menu).getAllByRole("menuitem", { name })) expect(item).toHaveAttribute("aria-disabled", "true");
    }
    await user.click(within(menu).getByRole("menuitem", { name: /^Eliminar 3 filas/ }));
    await vi.waitFor(() => expect(removals(api)).toEqual([{ rows: [[1, 1], [4, 5]] }]));
    expect(await screen.findByText("Eliminadas 3 filas")).toBeInTheDocument();
    expect(await screen.findByText(/^12\.477 filas/)).toBeInTheDocument();
    // the active cell stays there, with no more rows chosen than its own
    const after = await findGrid();
    expect(chosenRows(after)).toEqual([]);
    expect(cellAt(after, 1, 0)).toHaveAttribute("aria-selected", "true");
    // the step says which ones, numbered like the table
    const panel = screen.getByRole("complementary", { name: "Espacio de trabajo" });
    expect(await within(panel).findByText("3 filas · 2, 5–6")).toBeInTheDocument();
  });

  it("removes the rows of the selection with Ctrl+Delete", async () => {
    const { api, user } = setup();
    const grid = await findGrid();
    await user.click(cellAt(grid, 2, 1));
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}{Control>}{Delete}{/Control}");
    await vi.waitFor(() => expect(removals(api)).toEqual([{ rows: [[2, 3]] }]));
    expect(await screen.findByText("Eliminadas 2 filas")).toBeInTheDocument();
    // one more, where the active cell is now
    await user.keyboard("{Control>}{Backspace}{/Control}");
    await vi.waitFor(() => expect(removals(api)).toHaveLength(2));
    expect(removals(api)[1]).toEqual({ rows: [[2, 2]] });
    expect(await screen.findByText("Eliminada 1 fila")).toBeInTheDocument();
    expect(api.calls.some((call) => call.url.endsWith("/edit-cells"))).toBe(false);
  });

  it("adds a group by dragging with Ctrl", async () => {
    const { user } = setup();
    const grid = await findGrid();
    await user.click(rowHeader(grid, 0));
    await user.keyboard("{Control>}");
    await user.pointer([
      { keys: "[MouseLeft>]", target: rowHeader(grid, 3) },
      { target: rowHeader(grid, 6) },
      { target: rowHeader(grid, 5) },
      { keys: "[/MouseLeft]" },
    ]);
    await user.keyboard("{/Control}");
    expect(chosenRows(grid)).toEqual([0, 3, 4, 5]);
    // a plain click starts again
    await user.click(rowHeader(grid, 2));
    expect(chosenRows(grid)).toEqual([2]);
  });

  it("explains what does not work with rows that are not together", async () => {
    const { api, user } = setup();
    const grid = await findGrid();
    await user.click(rowHeader(grid, 0));
    await ctrlClick(user, rowHeader(grid, 2));
    for (const keys of ["{Control>}c{/Control}", "{Delete}"]) {
      await user.keyboard(keys);
      expect(screen.getAllByText(/^Las filas seleccionadas no están juntas/)[0]).toBeInTheDocument();
    }
    expect(api.calls.some((call) => call.url.includes("/copy?") || call.url.endsWith("/edit-cells"))).toBe(false);
    await user.keyboard("{Escape}");
    expect(chosenRows(grid)).toEqual([]);
  });

  it("does not remove every row when whole columns are selected", async () => {
    const { api, user } = setup();
    const grid = await findGrid();
    await user.click(within(grid).getByRole("columnheader", { name: /^amount/ }));
    await user.keyboard("{Control>}{Delete}{/Control}");
    expect(await screen.findByText(/^Selecciona las filas que quieres eliminar/)).toBeInTheDocument();
    expect(removals(api)).toEqual([]);
  });

  it("is not offered in an earlier state, which is read-only", async () => {
    const { api, user } = setup([{ id: "st_1", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} }]);
    await findGrid();
    const panel = screen.getByRole("complementary", { name: "Espacio de trabajo" });
    await user.click(within(panel).getByRole("button", { name: /^Origen/ }));
    await screen.findByRole("grid", { name: /^13\.480 filas/ }); // the state before the step (the fake adds rows to it)
    const grid = await findGrid();
    await user.pointer({ keys: "[MouseRight]", target: rowHeader(grid, 1) });
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: /^Eliminar/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}{Control>}{Delete}{/Control}");
    expect(removals(api)).toEqual([]);
  });

  it("asks to check the rows when something before the step changed", async () => {
    const { api, user } = setup([
      { id: "st_1", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
      { id: "st_2", enabled: true, function: "remove_rows", args: [], kwargs: { rows: [0, [1200, 1300]] }, source: "grid" },
    ]);
    api.rowsToCheck.ds_1 = ["st_2"];
    api.project!.rows_to_check = { ds_1: ["st_2"] };
    await findGrid();
    const panel = screen.getByRole("complementary", { name: "Espacio de trabajo" });
    expect(await within(panel).findByText("102 filas · 1, 1201–1301")).toBeInTheDocument();
    expect(within(panel).getByText("Revisa las filas: algo anterior a este paso cambió.")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: /^Acciones del paso 2/ }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Las filas son correctas" }));
    await vi.waitFor(() =>
      expect(within(panel).queryByText("Revisa las filas: algo anterior a este paso cambió.")).not.toBeInTheDocument());
    expect(api.calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/datasets/ds_1/steps/st_2", body: { rows_checked: true },
    });
  });
});
