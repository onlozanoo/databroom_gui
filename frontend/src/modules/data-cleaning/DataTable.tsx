import * as ContextMenu from "@radix-ui/react-context-menu";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";

import {
  fetchCopy, MAX_COPY_CELLS, MAX_EDIT_CELLS, useEditCells, useRemoveRows, useRowPages, type EditCellsVariables,
} from "../../api/datasets";
import type { CellValue, ColumnInfo, DatasetPreview } from "../../api/types";
import { errorText } from "../../i18n/errors";
import { useScale } from "../../theme/scale";
import { editText } from "../../ui/cellText";
import { dtypeCategory, equalsCondition, invalidReason } from "./cellText";
import styles from "./DataTable.module.css";
import {
  chooseRows,
  clampSelection,
  countRows,
  hasRow,
  inRect,
  moveSelection,
  rectColumns,
  rectOf,
  rectRows,
  rowsOf,
  selectAll,
  selectColumns,
  selectRows,
  single,
  withoutRows,
  withRows,
  type CellPos,
  type GridSelection,
  type RowRange,
} from "./gridSelection";

/** Lengths in px at 100 %: virtualization needs them as numbers, so they follow the size of the interface here. */
const ROW_HEIGHT = 28;
const HEADER_HEIGHT = 64;
const MIN_INDEX = 56;
const MIN_COLUMN = 96;
const MAX_COLUMN = 320;
const MIN_EDITOR = 160;
const CHAR_WIDTH = 8;
const CELL_PADDING = 24;

/** A fixed width per column, in px at 100 %: fits the header and a typical value. */
function columnWidth(column: ColumnInfo, sample: CellValue[][], index: number): number {
  let chars = Math.max(column.name.length, column.dtype.length, 12);
  for (const row of sample.slice(0, 50)) {
    const value = row[index];
    if (value !== null && value !== undefined) chars = Math.max(chars, String(value).length);
  }
  return Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, chars * CHAR_WIDTH + CELL_PADDING));
}

function Cell({ value }: { value: CellValue }) {
  if (value === null) return <span className={styles.null}>null</span>;
  return <>{String(value)}</>;
}

type Notice = { kind: "ok" | "error" | "busy"; text: string };

/** The inline editor of one cell: what is typed, what the cell held, and the message of an invalid value. */
interface Editor {
  row: number;
  col: number;
  text: string;
  initial: string;
  error: string | null;
}

/** Where the context menu was opened: a cell, a column header, a row number or the corner. */
type MenuTarget = { kind: "cell"; row: number; col: number } | { kind: "column"; col: number } | { kind: "row"; row: number } | { kind: "all" };

/** A new step opened from the table: the operation and the parameters its form starts with. */
export type TableAction = { operation: string; kwargs: Record<string, unknown> };

/** The cell, column header or row number under a pointer event (from the data-* attributes of the grid). */
function hit(target: EventTarget | null): { row?: number; col?: number; corner?: boolean } | null {
  const element = (target as HTMLElement | null)?.closest?.<HTMLElement>("[data-row], [data-col], [data-corner]");
  if (!element) return null;
  const { row, col, corner } = element.dataset;
  return {
    row: row === undefined ? undefined : Number(row),
    col: col === undefined ? undefined : Number(col),
    corner: corner !== undefined,
  };
}

/**
 * The whole dataset as an interactive grid, virtualized on rows and columns: only the visible cells are in
 * the DOM and rows are fetched from the backend in windows of PAGE_ROWS as the user scrolls.
 *
 * Selection (DESIGN_GUIDE section 6): click a cell, Shift + click or drag for a rectangle, click a column
 * header or a row number for whole columns / rows (Shift extends), the corner or Ctrl+A for everything. Ctrl + click
 * (or drag) on the row numbers adds rows that are not together, or takes them out.
 * Keyboard: arrows, Shift + arrows, Ctrl + arrows (grid edge), Home / End, Page Up / Page Down, Esc. Ctrl+C
 * copies the selection as tab-separated text (Ctrl+Shift+C with the column names), built by the backend so
 * rows that are not loaded are included.
 *
 * Editing (``editable``: the current state, no failing step): Enter, F2, a double click or typing opens the
 * cell editor (Enter / Tab save and move, Esc cancels); Delete empties the selection; Ctrl+V pastes
 * tab-separated text from the top-left cell (one value fills the selection; rows and columns are never
 * added). Each change is a Core edit_cells step. Ctrl+Delete removes the rows of the selection (a remove_rows step).
 * The context menu (right click, Shift+F10 or the menu key) offers all of it and opens operations filled for the cell
 * or column (``onAction``).
 */
export function DataTable({
  preview,
  revision,
  editable = false,
  onAction,
}: {
  preview: DatasetPreview;
  revision: number;
  editable?: boolean;
  /** Opens an operation's form filled with parameters; omitted when no step can be added (a failing step). */
  onAction?: (action: TableAction) => void;
}) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLTableElement>(null);
  const idPrefix = useId();
  const total = preview.total_rows;
  const columns = preview.columns;
  const [rawSelection, setSelection] = useState<GridSelection | null>(null);
  const selection = clampSelection(rawSelection, total, columns.length);
  const [notice, setNotice] = useState<Notice | null>(null);
  const dragging = useRef<"cells" | "columns" | "rows" | null>(null);
  /** While rows are added or taken out with Ctrl: the rows there were, where it started and which of the two. */
  const toggling = useRef<{ base: RowRange[]; from: number; add: boolean } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const editorRef = useRef<HTMLInputElement>(null);
  const editorClosing = useRef(false);
  const [menuTarget, setMenuTarget] = useState<MenuTarget | null>(null);
  const editCells = useEditCells();
  const removeRows = useRemoveRows();
  const categories = useMemo(() => columns.map((column) => dtypeCategory(column.dtype)), [columns]);

  // whole px: rows and columns stay aligned and their lines sharp at every size
  const scale = useScale((state) => state.scale);
  const rowHeight = Math.ceil(ROW_HEIGHT * scale);
  const headerHeight = Math.ceil(HEADER_HEIGHT * scale);
  const widths = useMemo(
    () => columns.map((column, index) => Math.ceil(columnWidth(column, preview.rows, index) * scale)),
    [columns, preview.rows, scale],
  );
  const offsets = useMemo(() => {
    const starts: number[] = [];
    let sum = 0;
    for (const width of widths) {
      starts.push(sum);
      sum += width;
    }
    return starts;
  }, [widths]);
  const indexWidth = Math.ceil(Math.max(MIN_INDEX, String(total).length * CHAR_WIDTH + CELL_PADDING) * scale);

  const rowVirtualizer = useVirtualizer({
    count: total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    scrollMargin: headerHeight,
    overscan: 10,
  });
  const columnVirtualizer = useVirtualizer({
    count: columns.length,
    horizontal: true,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => widths[index],
    scrollMargin: indexWidth,
    overscan: 3,
  });

  // another size of the interface: every row and column is measured again, and the first row shown stays the first
  const measuredScale = useRef(scale);
  useLayoutEffect(() => {
    if (measuredScale.current === scale) return;
    const element = scrollRef.current;
    const row = element ? element.scrollTop / Math.ceil(ROW_HEIGHT * measuredScale.current) : 0;
    const across = element ? element.scrollLeft / measuredScale.current : 0;
    measuredScale.current = scale;
    rowVirtualizer.measure();
    columnVirtualizer.measure();
    if (element) {
      element.scrollTop = row * rowHeight;
      element.scrollLeft = across * scale;
    }
  }, [scale, rowHeight, rowVirtualizer, columnVirtualizer]);

  const virtualRows = rowVirtualizer.getVirtualItems();
  const virtualColumns = columnVirtualizer.getVirtualItems();
  const first = virtualRows[0]?.index ?? 0;
  const last = virtualRows[virtualRows.length - 1]?.index ?? -1;
  const pages = useRowPages(preview, revision, first, last);

  const dataWidth = columnVirtualizer.getTotalSize();
  const padLeft = virtualColumns.length ? virtualColumns[0].start - indexWidth : 0;
  const padRight = virtualColumns.length
    ? dataWidth - (virtualColumns[virtualColumns.length - 1].end - indexWidth)
    : 0;
  const rowWidth = indexWidth + dataWidth;

  // a copy notice fades after a while; a new selection clears it
  useEffect(() => {
    if (!notice || notice.kind === "busy") return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // dragging ends wherever the button is released
  useEffect(() => {
    const stop = () => {
      dragging.current = null;
      toggling.current = null;
    };
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  /** Scroll so that a cell is fully visible below the sticky header and right of the row numbers. */
  const reveal = (cell: CellPos) => {
    const element = scrollRef.current;
    if (!element || !element.clientHeight) return;
    const top = headerHeight + cell.row * rowHeight;
    if (top < element.scrollTop + headerHeight) element.scrollTop = top - headerHeight;
    else if (top + rowHeight > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + rowHeight - element.clientHeight;
    }
    const left = indexWidth + offsets[cell.col];
    const right = left + widths[cell.col];
    if (left < element.scrollLeft + indexWidth) element.scrollLeft = left - indexWidth;
    else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth;
  };

  const choose = (next: GridSelection, follow: CellPos = next.focus) => {
    setSelection(next);
    setNotice((current) => (current?.kind === "busy" ? current : null));
    reveal(follow);
  };

  /** Copy, paste and empty work on a rectangle: says so (and returns true) when the rows chosen are apart. */
  const rowsApart = () => {
    if (!selection?.rows) return false;
    setNotice({ kind: "error", text: t("table.rowsApart") });
    return true;
  };

  const copy = async (header: boolean) => {
    if (!selection || rowsApart()) return;
    const rect = rectOf(selection);
    const cells = rectRows(rect) * rectColumns(rect);
    if (cells > MAX_COPY_CELLS) {
      setNotice({ kind: "error", text: t("errors.selection_too_large") });
      return;
    }
    setNotice({ kind: "busy", text: t("table.copying") });
    try {
      const result = await fetchCopy(preview.dataset_id, preview.at ?? null, rect, header);
      await navigator.clipboard.writeText(result.text);
      setNotice({
        kind: "ok",
        text: t(header ? "table.copiedHeader" : "table.copied", { count: cells, value: number.format(cells) }),
      });
    } catch (error) {
      setNotice({ kind: "error", text: errorText(t, error) });
    }
  };

  /** Make one change (a step of the dataset); the table is fetched again when it is done. */
  const save = async (change: () => Promise<unknown>, done?: string) => {
    setNotice({ kind: "busy", text: t("table.saving") });
    try {
      await change();
      setNotice(done ? { kind: "ok", text: done } : null);
      return true;
    } catch (error) {
      setNotice({ kind: "error", text: errorText(t, error) });
      return false;
    }
  };

  const send = (variables: Omit<EditCellsVariables, "datasetId">, done?: string) =>
    save(() => editCells.edit({ datasetId: preview.dataset_id, ...variables }), done);

  /** Remove the rows of the selection. Undo brings them back, so nothing is asked. */
  const removeSelected = async () => {
    if (!editable || !selection || removeRows.isPending) return;
    const area = rectOf(selection);
    if (!selection.rows && total > 1 && area.top === 0 && area.bottom === total - 1 && rectColumns(area) < columns.length) {
      setNotice({ kind: "error", text: t("table.chooseRows") }); // whole columns: every row would go
      return;
    }
    const rows = rowsOf(selection);
    const count = countRows(rows);
    const removed = await save(
      () => removeRows.remove({ datasetId: preview.dataset_id, rows }),
      t("table.removed", { count, value: number.format(count) }),
    );
    // the row that takes the place of the first one becomes the active one
    if (removed) setSelection(single({ row: rows[0][0], col: selection.anchor.col }));
  };

  const startEdit = (cell: CellPos, typed?: string) => {
    if (!editable) return;
    const initial = editText(pages.row(cell.row)?.[cell.col]);
    reveal(cell);
    editorClosing.current = false;
    setEditor({ row: cell.row, col: cell.col, text: typed ?? initial, initial, error: null });
  };

  const closeEditor = () => {
    editorClosing.current = true;
    setEditor(null);
    gridRef.current?.focus({ preventScroll: true });
  };

  /** Save the editor (when the value changed and fits the column type) and move the active cell. */
  const commitEdit = (move: { row: number; col: number } | null) => {
    if (!editor) return;
    const reason = invalidReason(editor.text, categories[editor.col]);
    if (reason) {
      setEditor({ ...editor, error: t(`cells.invalid_${reason}`) });
      editorRef.current?.focus();
      return;
    }
    const { row, col, text, initial } = editor;
    closeEditor();
    if (move) {
      const next = {
        row: Math.min(Math.max(row + move.row, 0), total - 1),
        col: Math.min(Math.max(col + move.col, 0), columns.length - 1),
      };
      choose(single(next));
    }
    if (text !== initial) void send({ row, column: col, mode: "edit", text });
  };

  const selectionSize = (current: GridSelection) => {
    const area = rectOf(current);
    return { area, cells: rectRows(area) * rectColumns(area) };
  };

  const clear = () => {
    if (!editable || !selection || rowsApart()) return;
    const { area, cells } = selectionSize(selection);
    if (cells > MAX_EDIT_CELLS) {
      setNotice({ kind: "error", text: t("errors.edit_too_large", { limit: number.format(MAX_EDIT_CELLS) }) });
      return;
    }
    void send(
      { row: area.top, column: area.left, height: rectRows(area), width: rectColumns(area), mode: "clear" },
      t("table.cleared", { count: cells, value: number.format(cells) }),
    );
  };

  const paste = (text: string) => {
    if (!selection) return;
    if (!editable) {
      setNotice({ kind: "error", text: t("table.readOnly") });
      return;
    }
    if (!text || rowsApart()) return;
    const { area } = selectionSize(selection);
    void send(
      { row: area.top, column: area.left, height: rectRows(area), width: rectColumns(area), mode: "paste", text },
      t("table.pasted"),
    );
  };

  const pasteFromClipboard = async () => {
    try {
      paste(await navigator.clipboard.readText());
    } catch {
      setNotice({ kind: "error", text: t("table.pasteDenied") });
    }
  };

  /** Open the context menu at the active cell (Shift+F10 / the menu key): the same as a right click there. */
  const openMenuAtActive = (current: GridSelection) => {
    const cell = current.anchor;
    reveal(cell);
    const element = gridRef.current?.querySelector<HTMLElement>(`[data-row="${cell.row}"][data-col="${cell.col}"]`);
    const box = element?.getBoundingClientRect();
    (element ?? gridRef.current)?.dispatchEvent(
      new window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: box ? box.left + box.width / 2 : 0,
        clientY: box ? box.top + box.height / 2 : 0,
      }),
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (total < 1 || columns.length < 1) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const current = selection ?? single({ row: 0, col: 0 });
    const key = event.key;
    if (ctrl && !event.altKey && key.toLowerCase() === "a") {
      event.preventDefault();
      choose(selectAll(total, columns.length), current.anchor);
      return;
    }
    if (ctrl && !event.altKey && key.toLowerCase() === "c") {
      event.preventDefault();
      void copy(event.shiftKey);
      return;
    }
    if (ctrl && !event.altKey && (key === "Delete" || key === "Backspace")) {
      event.preventDefault();
      void removeSelected();
      return;
    }
    if (ctrl || event.altKey) {
      // Ctrl+V: the paste event brings the clipboard text (see onPaste)
    } else if (key === "ContextMenu" || (key === "F10" && event.shiftKey)) {
      event.preventDefault();
      openMenuAtActive(current);
      return;
    } else if (editable && (key === "Enter" || key === "F2")) {
      event.preventDefault();
      startEdit(current.anchor);
      return;
    } else if (editable && (key === "Delete" || key === "Backspace")) {
      event.preventDefault();
      clear();
      return;
    } else if (editable && key.length === 1) {
      event.preventDefault();
      startEdit(current.anchor, key);
      return;
    }
    if (key === "Escape" && selection && (selection.rows || selection.anchor.row !== selection.focus.row || selection.anchor.col !== selection.focus.col)) {
      event.preventDefault();
      event.stopPropagation();
      choose(single(selection.anchor), selection.anchor);
      return;
    }
    if (event.altKey) return;
    const page = Math.max(1, Math.floor(((scrollRef.current?.clientHeight ?? 0) - headerHeight) / rowHeight) - 1);
    const next = moveSelection(current, key, { shift: event.shiftKey, ctrl }, total, columns.length, page);
    if (!next) return;
    event.preventDefault();
    choose(next);
  };

  /** Whether the selection is of whole rows. */
  const isWholeRows = (current: GridSelection) => {
    const area = rectOf(current);
    return area.left === 0 && area.right === columns.length - 1;
  };

  /** The selection after adding the rows up to ``row`` to those there were, or taking them out. */
  const toggled = (row: number): GridSelection => {
    const { base, from, add } = toggling.current!;
    const rows = (add ? withRows : withoutRows)(base, from, row);
    return rows.length ? chooseRows(rows, row, columns.length) : single({ row, col: 0 });
  };

  const onPointerDown = (event: PointerEvent<HTMLTableElement>) => {
    if (event.button !== 0 || total < 1 || columns.length < 1) return;
    const target = hit(event.target);
    if (!target) return;
    event.preventDefault(); // no text selection; the grid takes the focus instead
    gridRef.current?.focus({ preventScroll: true });
    const shift = event.shiftKey && selection !== null;
    if (target.corner) {
      choose(selectAll(total, columns.length), { row: 0, col: 0 });
    } else if (target.row !== undefined && target.col !== undefined) {
      const cell = { row: target.row, col: target.col };
      choose(shift && selection ? { anchor: selection.anchor, focus: cell } : single(cell));
      dragging.current = "cells";
    } else if (target.col !== undefined) {
      const from = shift && selection ? selection.anchor.col : target.col;
      choose(selectColumns(from, target.col, total), { row: selection?.focus.row ?? 0, col: target.col });
      dragging.current = "columns";
    } else if (target.row !== undefined && (event.ctrlKey || event.metaKey)) {
      const base = selection && isWholeRows(selection) ? rowsOf(selection) : [];
      const from = shift && selection && base.length ? selection.anchor.row : target.row;
      toggling.current = { base, from, add: from !== target.row || !hasRow(base, target.row) };
      choose(toggled(target.row), { row: target.row, col: selection?.focus.col ?? 0 });
      dragging.current = "rows";
    } else if (target.row !== undefined) {
      const from = shift && selection ? selection.anchor.row : target.row;
      choose(selectRows(from, target.row, columns.length), { row: target.row, col: selection?.focus.col ?? 0 });
      dragging.current = "rows";
    }
  };

  const onPointerOver = (event: PointerEvent<HTMLTableElement>) => {
    if (!dragging.current || !selection || !(event.buttons & 1)) return;
    const target = hit(event.target);
    if (!target) return;
    if (dragging.current === "cells" && target.row !== undefined && target.col !== undefined) {
      setSelection({ anchor: selection.anchor, focus: { row: target.row, col: target.col } });
    } else if (dragging.current === "columns" && target.col !== undefined) {
      setSelection(selectColumns(selection.anchor.col, target.col, total));
    } else if (dragging.current === "rows" && target.row !== undefined) {
      setSelection(toggling.current ? toggled(target.row) : selectRows(selection.anchor.row, target.row, columns.length));
    }
  };

  const onDoubleClick = (event: MouseEvent<HTMLTableElement>) => {
    const target = hit(event.target);
    if (target?.row !== undefined && target.col !== undefined) startEdit({ row: target.row, col: target.col });
  };

  const isSelected = (row: number, col: number) =>
    selection !== null && (selection.rows ? hasRow(selection.rows, row) : inRect(rectOf(selection), row, col));

  /** Right click: what was clicked becomes the menu's target (and the selection, unless it is inside it). */
  const onContextMenu = (event: MouseEvent<HTMLTableElement>) => {
    const target = hit(event.target);
    gridRef.current?.focus({ preventScroll: true });
    if (!target || total < 1 || columns.length < 1) {
      setMenuTarget({ kind: "all" });
      return;
    }
    const area = selection ? rectOf(selection) : null;
    if (target.corner) {
      choose(selectAll(total, columns.length), { row: 0, col: 0 });
      setMenuTarget({ kind: "all" });
    } else if (target.row !== undefined && target.col !== undefined) {
      if (!isSelected(target.row, target.col)) choose(single({ row: target.row, col: target.col }));
      setMenuTarget({ kind: "cell", row: target.row, col: target.col });
    } else if (target.col !== undefined) {
      const whole = area !== null && area.top === 0 && area.bottom === total - 1;
      if (!whole || target.col < area.left || target.col > area.right) {
        choose(selectColumns(target.col, target.col, total), { row: selection?.focus.row ?? 0, col: target.col });
      }
      setMenuTarget({ kind: "column", col: target.col });
    } else if (target.row !== undefined) {
      if (!selection || !isWholeRows(selection) || !isSelected(target.row, 0)) {
        choose(selectRows(target.row, target.row, columns.length), { row: target.row, col: selection?.focus.col ?? 0 });
      }
      setMenuTarget({ kind: "row", row: target.row });
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTableElement>) => {
    event.preventDefault();
    paste(event.clipboardData.getData("text/plain"));
  };

  /** Columns a header action applies to: the selected whole columns, or the one clicked. */
  const menuColumns = (col: number): string[] => {
    const area = selection ? rectOf(selection) : null;
    if (area && area.top === 0 && area.bottom === total - 1 && col >= area.left && col <= area.right) {
      return columns.slice(area.left, area.right + 1).map((column) => column.name);
    }
    return [columns[col].name];
  };

  const act = (operation: string, kwargs: Record<string, unknown>) => onAction?.({ operation, kwargs });

  const menuItems = () => {
    const item = (key: string, label: string, onSelect: () => void, options: { disabled?: boolean; hint?: string } = {}) => (
      <ContextMenu.Item key={key} className={styles.menuItem} disabled={options.disabled} onSelect={onSelect}>
        <span>{label}</span>
        {options.hint && <span className={styles.menuHint}>{options.hint}</span>}
      </ContextMenu.Item>
    );
    const separator = (key: string) => <ContextMenu.Separator key={key} className={styles.menuSeparator} />;
    const target = menuTarget ?? { kind: "all" as const };
    const block = selection !== null && !selection.rows; // what copy, paste and empty need
    const items = [
      item("copy", t("table.menu.copy"), () => void copy(false), { hint: "Ctrl+C", disabled: !block }),
      item("copyHeader", t("table.menu.copyHeader"), () => void copy(true), { hint: "Ctrl+Shift+C", disabled: !block }),
    ];
    if (selection?.rows) {
      items.unshift(
        <ContextMenu.Label key="apart" className={styles.menuNote}>{t("table.rowsApart")}</ContextMenu.Label>,
      );
    }
    if (editable) {
      items.push(item("paste", t("table.menu.paste"), () => void pasteFromClipboard(), { hint: "Ctrl+V", disabled: !block }));
    }
    if (target.kind === "cell" && editable) {
      items.push(item("edit", t("table.menu.edit"), () => startEdit({ row: target.row, col: target.col }), { hint: "F2" }));
    }
    if (editable) items.push(item("clear", t("table.menu.clear"), clear, { hint: t("table.menu.deleteKey"), disabled: !block }));
    if (editable && selection && (target.kind === "row" || target.kind === "cell")) {
      const count = countRows(rowsOf(selection));
      items.push(
        separator("rows"),
        item("removeRows", t("table.menu.removeRows", { count, value: number.format(count) }), () => void removeSelected(), {
          hint: `Ctrl+${t("table.menu.deleteKey")}`,
        }),
      );
    }
    if (!onAction) return items;
    if (target.kind === "cell") {
      const column = columns[target.col].name;
      const value = pages.row(target.row)?.[target.col];
      if (value !== undefined) {
        const where = equalsCondition(column, value, categories[target.col]);
        items.push(
          separator("ops"),
          <ContextMenu.Label key="label" className={styles.menuLabel}>
            {`${column} = ${value === null ? "null" : editText(value)}`}
          </ContextMenu.Label>,
          item("keep", t("table.menu.keepEqual"), () => act("filter_rows", { where, keep: true })),
          item("drop", t("table.menu.dropEqual"), () => act("filter_rows", { where, keep: false })),
        );
        if (value === null) {
          items.push(item("fill", t("table.menu.fillMissing"), () => act("handle_missing", { strategy: "value", columns: [column] })));
        } else {
          const text = editText(value);
          items.push(item("replace", t("table.menu.replaceValue"), () => act("replace_values", { columns: [column], mapping: { [text]: text } })));
        }
      }
    } else if (target.kind === "column") {
      const names = menuColumns(target.col);
      const label = names.length === 1 ? names[0] : t("table.menu.columns", { count: names.length });
      items.push(
        separator("ops"),
        <ContextMenu.Label key="label" className={styles.menuLabel}>{label}</ContextMenu.Label>,
        item("asc", t("table.menu.sortAscending"), () => act("sort_rows", { by: names, descending: false })),
        item("desc", t("table.menu.sortDescending"), () => act("sort_rows", { by: names, descending: true })),
        item("rename", t("table.menu.rename"), () => act("rename_columns", { mapping: Object.fromEntries(names.map((name) => [name, name])) })),
        item("cast", t("table.menu.changeType"), () => act("cast_types", { types: Object.fromEntries(names.map((name) => [name, ""])) })),
        item("fill", t("table.menu.fillMissing"), () => act("handle_missing", { strategy: "value", columns: names })),
        item("dups", t("table.menu.dropDuplicates"), () => act("drop_duplicates", { subset: names })),
        item("dropColumns", t("table.menu.dropColumns", { count: names.length }), () => act("select_columns", { columns: names, mode: "drop" })),
      );
    }
    return items;
  };

  const header = (column: ColumnInfo) =>
    t("table.missing", {
      count: column.missing,
      value: number.format(column.missing),
      percent: total ? number.format(Math.round((column.missing / total) * 1000) / 10) : "0",
    });

  const rect = selection ? rectOf(selection) : null;
  const active = selection?.anchor ?? null;
  const cellId = (row: number, col: number) => `${idPrefix}-r${row}-c${col}`;
  const activeRendered =
    active !== null &&
    virtualRows.some((item) => item.index === active.row) &&
    virtualColumns.some((item) => item.index === active.col);
  const wholeColumns = rect !== null && rect.top === 0 && rect.bottom === total - 1;
  const wholeRows = selection !== null && isWholeRows(selection);

  let summary = "";
  if (selection?.rows) {
    const count = countRows(selection.rows);
    summary = t("table.selectionRows", { count, value: number.format(count) });
  } else if (rect && active) {
    const cells = rectRows(rect) * rectColumns(rect);
    summary =
      cells === 1
        ? t("table.selectionCell", { row: number.format(active.row + 1), column: columns[active.col]?.name ?? "" })
        : t("table.selectionRange", {
            rows: number.format(rectRows(rect)),
            columns: number.format(rectColumns(rect)),
            cells: number.format(cells),
          });
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.captionRow}>
        <p className={styles.caption} id={`${idPrefix}-caption`}>
          {t("table.complete", { count: total, total: number.format(total) })}
          {" · "}
          {t("table.columns", { count: preview.total_columns, total: number.format(preview.total_columns) })}
        </p>
        <p className={styles.selection} title={t("table.keys")}>
          {summary}
        </p>
        <p
          role="status"
          className={notice?.kind === "error" ? styles.noticeError : styles.notice}
        >
          {notice?.text}
        </p>
      </div>
      <p id={`${idPrefix}-keys`} className="visually-hidden">
        {t("table.keys")}
      </p>
      <ContextMenu.Root modal={false}>
        <ContextMenu.Trigger asChild>
          <div
            ref={scrollRef}
            className={styles.scroll}
            role="region"
            aria-labelledby={`${idPrefix}-caption`}
            data-virtual-scroll=""
          >
            <table
              ref={gridRef}
              className={styles.table}
              style={{ width: rowWidth }}
              role="grid"
              tabIndex={0}
              aria-labelledby={`${idPrefix}-caption`}
              aria-describedby={`${idPrefix}-keys`}
              aria-multiselectable="true"
              aria-readonly={editable ? undefined : true}
              aria-rowcount={total + 1}
              aria-colcount={columns.length + 1}
              aria-activedescendant={activeRendered && active ? cellId(active.row, active.col) : undefined}
              onKeyDown={onKeyDown}
              onPointerDown={onPointerDown}
              onPointerOver={onPointerOver}
              onDoubleClick={onDoubleClick}
              onContextMenu={onContextMenu}
              onPaste={onPaste}
              onFocus={(event) => {
                if (event.target === event.currentTarget && !selection && total > 0 && columns.length > 0) {
                  setSelection(single({ row: 0, col: 0 }));
                }
              }}
            >
              <thead className={styles.head} style={{ height: headerHeight }}>
                <tr className={styles.row} style={{ width: rowWidth }} aria-rowindex={1}>
                  <th
                    scope="col"
                    className={`${styles.index} ${styles.corner}`}
                    style={{ width: indexWidth }}
                    aria-colindex={1}
                    data-corner=""
                    title={t("table.selectAll")}
                  >
                    <span className="visually-hidden">{t("table.rowNumber")}</span>
                  </th>
                  {padLeft > 0 && <th aria-hidden="true" role="presentation" style={{ width: padLeft }} />}
                  {virtualColumns.map((virtual) => {
                    const column = columns[virtual.index];
                    const marked = rect !== null && virtual.index >= rect.left && virtual.index <= rect.right;
                    return (
                      <th
                        key={virtual.key}
                        scope="col"
                        className={[styles.header, marked && (wholeColumns ? styles.headerFull : styles.headerMarked)]
                          .filter(Boolean)
                          .join(" ")}
                        style={{ width: virtual.size }}
                        aria-colindex={virtual.index + 2}
                        aria-selected={marked && wholeColumns ? true : undefined}
                        title={column.name}
                        data-col={virtual.index}
                      >
                        <span className={styles.name}>{column.name}</span>
                        <span className={styles.dtype}>{column.dtype}</span>
                        <span className={column.missing ? styles.missing : styles.complete}>{header(column)}</span>
                      </th>
                    );
                  })}
                  {padRight > 0 && <th aria-hidden="true" role="presentation" style={{ width: padRight }} />}
                </tr>
              </thead>
              <tbody className={styles.body} style={{ height: rowVirtualizer.getTotalSize() }}>
                {virtualRows.map((virtual) => {
                  const row = pages.row(virtual.index);
                  const rowMarked = selection !== null && hasRow(rowsOf(selection), virtual.index);
                  return (
                    <tr
                      key={virtual.key}
                      className={styles.row}
                      style={{ width: rowWidth, height: rowHeight, transform: `translateY(${virtual.start - headerHeight}px)` }}
                      aria-rowindex={virtual.index + 2}
                      aria-busy={row ? undefined : true}
                    >
                      <th
                        scope="row"
                        className={[styles.index, rowMarked && (wholeRows ? styles.indexFull : styles.indexMarked)]
                          .filter(Boolean)
                          .join(" ")}
                        style={{ width: indexWidth }}
                        aria-colindex={1}
                        aria-selected={rowMarked && wholeRows ? true : undefined}
                        data-row={virtual.index}
                      >
                        {number.format(virtual.index + 1)}
                      </th>
                      {padLeft > 0 && <td aria-hidden="true" role="presentation" style={{ width: padLeft }} />}
                      {virtualColumns.map((column) => {
                        const value = row ? row[column.index] : undefined;
                        const numeric = typeof value === "number";
                        const selected = rowMarked && rect !== null && column.index >= rect.left && column.index <= rect.right;
                        const isActive = active !== null && active.row === virtual.index && active.col === column.index;
                        return (
                          <td
                            key={column.key}
                            id={cellId(virtual.index, column.index)}
                            role="gridcell"
                            className={[
                              row ? (numeric ? styles.numeric : undefined) : styles.pending,
                              selected && styles.selected,
                              isActive && styles.active,
                            ]
                              .filter(Boolean)
                              .join(" ") || undefined}
                            style={{ width: column.size }}
                            aria-colindex={column.index + 2}
                            aria-selected={selected}
                            data-row={virtual.index}
                            data-col={column.index}
                          >
                            {row && <Cell value={value ?? null} />}
                          </td>
                        );
                      })}
                      {padRight > 0 && <td aria-hidden="true" role="presentation" style={{ width: padRight }} />}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {editor && (
              <div
                className={styles.editor}
                style={{
                  top: headerHeight + editor.row * rowHeight,
                  left: indexWidth + offsets[editor.col],
                  width: Math.max(widths[editor.col], Math.ceil(MIN_EDITOR * scale)),
                }}
              >
                <input
                  ref={editorRef}
                  autoFocus
                  className={styles.editorInput}
                  style={{ height: rowHeight }}
                  value={editor.text}
                  aria-label={t("table.editCell", { row: number.format(editor.row + 1), column: columns[editor.col]?.name ?? "" })}
                  aria-invalid={editor.error ? true : undefined}
                  aria-describedby={editor.error ? `${idPrefix}-editor-error` : undefined}
                  onChange={(event) => setEditor({ ...editor, text: event.target.value, error: null })}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitEdit({ row: event.shiftKey ? -1 : 1, col: 0 });
                    } else if (event.key === "Tab") {
                      event.preventDefault();
                      commitEdit({ row: 0, col: event.shiftKey ? -1 : 1 });
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      closeEditor();
                    }
                  }}
                  onBlur={() => {
                    if (editorClosing.current) return;
                    if (invalidReason(editor.text, categories[editor.col])) closeEditor();
                    else commitEdit(null);
                  }}
                />
                {editor.error && (
                  <p id={`${idPrefix}-editor-error`} role="alert" className={styles.editorError}>
                    {editor.error}
                  </p>
                )}
              </div>
            )}
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content className={styles.menu} aria-label={t("table.menu.label")}>
            {menuItems()}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      {total === 0 && <p className={styles.empty}>{t("table.noRows")}</p>}
      {pages.error && (
        <p role="alert" className={styles.windowError}>
          {t("table.windowError")}
        </p>
      )}
    </div>
  );
}
