/** A cell of the data grid: 0-based row and column (the row-number column is not counted). */
export interface CellPos {
  row: number;
  col: number;
}

/** Rows ``first`` .. ``last``, both included (0-based). */
export type RowRange = [first: number, last: number];

/**
 * A rectangular selection: ``anchor`` is the active cell (where it started), ``focus`` the opposite corner,
 * moved by Shift + arrows, Shift + click or dragging.
 */
export interface GridSelection {
  anchor: CellPos;
  focus: CellPos;
  /** Whole rows that are not together (Ctrl + click on their numbers): these are the selection then, and ``anchor``
   *  is in one of them. Sorted ranges that do not touch each other, always more than one. */
  rows?: RowRange[];
}

export interface Rect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export const single = (cell: CellPos): GridSelection => ({ anchor: cell, focus: cell });

export function rectOf(selection: GridSelection): Rect {
  const { anchor, focus } = selection;
  return {
    top: Math.min(anchor.row, focus.row),
    bottom: Math.max(anchor.row, focus.row),
    left: Math.min(anchor.col, focus.col),
    right: Math.max(anchor.col, focus.col),
  };
}

export const rectRows = (rect: Rect) => rect.bottom - rect.top + 1;
export const rectColumns = (rect: Rect) => rect.right - rect.left + 1;

export const inRect = (rect: Rect, row: number, col: number) =>
  row >= rect.top && row <= rect.bottom && col >= rect.left && col <= rect.right;

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

/** The selection kept inside a grid of ``rows`` × ``cols`` (null when the grid has no cell). */
export function clampSelection(selection: GridSelection | null, rows: number, cols: number): GridSelection | null {
  if (!selection || rows < 1 || cols < 1) return null;
  const fit = (cell: CellPos) => ({ row: clamp(cell.row, rows - 1), col: clamp(cell.col, cols - 1) });
  const anchor = fit(selection.anchor);
  const focus = fit(selection.focus);
  if (selection.rows) {
    if (selection.rows[selection.rows.length - 1][1] < rows && focus.col === selection.focus.col) return selection;
    const inside = selection.rows.filter(([first]) => first < rows);
    return inside.length ? chooseRows(withRows(inside, inside[0][0], inside[0][0], rows), anchor.row, cols) : null;
  }
  if (
    anchor.row === selection.anchor.row && anchor.col === selection.anchor.col &&
    focus.row === selection.focus.row && focus.col === selection.focus.col
  ) {
    return selection;
  }
  return { anchor, focus };
}

export const selectAll = (rows: number, cols: number): GridSelection => ({
  anchor: { row: 0, col: 0 },
  focus: { row: rows - 1, col: cols - 1 },
});

/** Whole columns ``from`` .. ``to`` (clicking a column header; Shift extends from the active column). */
export const selectColumns = (from: number, to: number, rows: number): GridSelection => ({
  anchor: { row: 0, col: from },
  focus: { row: rows - 1, col: to },
});

/** Whole rows ``from`` .. ``to`` (clicking a row number). */
export const selectRows = (from: number, to: number, cols: number): GridSelection => ({
  anchor: { row: from, col: 0 },
  focus: { row: to, col: cols - 1 },
});

/** ``ranges`` and the rows ``from`` .. ``to`` too, inside a grid of ``total`` rows. */
export function withRows(ranges: RowRange[], from: number, to: number, total = Infinity): RowRange[] {
  const result: RowRange[] = [];
  const added: RowRange = [Math.min(from, to), Math.max(from, to)];
  for (const [first, last] of [...ranges, added].sort((a, b) => a[0] - b[0])) {
    const previous = result[result.length - 1];
    const end = Math.min(last, total - 1);
    if (previous && first <= previous[1] + 1) previous[1] = Math.max(previous[1], end);
    else result.push([first, end]);
  }
  return result;
}

/** ``ranges`` without the rows ``from`` .. ``to``. */
export function withoutRows(ranges: RowRange[], from: number, to: number): RowRange[] {
  const [start, end] = [Math.min(from, to), Math.max(from, to)];
  return ranges.flatMap(([first, last]) =>
    ([[first, Math.min(last, start - 1)], [Math.max(first, end + 1), last]] as RowRange[]).filter(([a, b]) => a <= b),
  );
}

export const hasRow = (ranges: RowRange[], row: number) => ranges.some(([first, last]) => row >= first && row <= last);

export const countRows = (ranges: RowRange[]) => ranges.reduce((sum, [first, last]) => sum + last - first + 1, 0);

/** The rows a selection covers. */
export const rowsOf = (selection: GridSelection): RowRange[] => {
  const { top, bottom } = rectOf(selection);
  return selection.rows ?? [[top, bottom]];
};

/** Whole rows as a selection (a rectangle when they are together) with its active cell in ``active``, or in the
 *  closest of them above it (below, when there is none). */
export function chooseRows(ranges: RowRange[], active: number, cols: number): GridSelection {
  if (ranges.length === 1) {
    const [first, last] = ranges[0];
    return active === last ? selectRows(last, first, cols) : selectRows(first, last, cols);
  }
  const above = ranges.filter(([first]) => first <= active);
  const near = above[above.length - 1] ?? ranges[0];
  const row = Math.min(Math.max(active, near[0]), near[1]);
  return { ...selectRows(row, row, cols), rows: ranges };
}

export interface MoveKeys {
  shift: boolean;
  ctrl: boolean;
}

/**
 * The selection after a navigation key, or null when the key does not move it. Without Shift the active
 * cell moves and the selection collapses to it; with Shift the opposite corner moves. Ctrl + arrow goes to
 * the edge of the grid, Home / End to the first / last column (with Ctrl, the first / last cell), Page Up /
 * Page Down by ``page`` rows.
 */
export function moveSelection(
  selection: GridSelection,
  key: string,
  { shift, ctrl }: MoveKeys,
  rows: number,
  cols: number,
  page: number,
): GridSelection | null {
  const from = shift ? selection.focus : selection.anchor;
  let { row, col } = from;
  switch (key) {
    case "ArrowUp":
      row = ctrl ? 0 : row - 1;
      break;
    case "ArrowDown":
      row = ctrl ? rows - 1 : row + 1;
      break;
    case "ArrowLeft":
      col = ctrl ? 0 : col - 1;
      break;
    case "ArrowRight":
      col = ctrl ? cols - 1 : col + 1;
      break;
    case "Home":
      col = 0;
      if (ctrl) row = 0;
      break;
    case "End":
      col = cols - 1;
      if (ctrl) row = rows - 1;
      break;
    case "PageUp":
      row -= Math.max(1, page);
      break;
    case "PageDown":
      row += Math.max(1, page);
      break;
    default:
      return null;
  }
  const next = { row: clamp(row, rows - 1), col: clamp(col, cols - 1) };
  return shift ? { anchor: selection.anchor, focus: next } : single(next);
}
