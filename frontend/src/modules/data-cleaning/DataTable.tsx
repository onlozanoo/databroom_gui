import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";

import { fetchCopy, MAX_COPY_CELLS, useRowPages } from "../../api/datasets";
import type { CellValue, ColumnInfo, DatasetPreview } from "../../api/types";
import { errorText } from "../../i18n/errors";
import styles from "./DataTable.module.css";
import {
  clampSelection,
  inRect,
  moveSelection,
  rectColumns,
  rectOf,
  rectRows,
  selectAll,
  selectColumns,
  selectRows,
  single,
  type CellPos,
  type GridSelection,
} from "./gridSelection";

const ROW_HEIGHT = 28;
const HEADER_HEIGHT = 64;
const MIN_COLUMN = 96;
const MAX_COLUMN = 320;
const CHAR_WIDTH = 8;

/** A fixed width per column (virtualization needs it): fits the header and a typical value. */
function columnWidth(column: ColumnInfo, sample: CellValue[][], index: number): number {
  let chars = Math.max(column.name.length, column.dtype.length, 12);
  for (const row of sample.slice(0, 50)) {
    const value = row[index];
    if (value !== null && value !== undefined) chars = Math.max(chars, String(value).length);
  }
  return Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, chars * CHAR_WIDTH + 24));
}

function Cell({ value }: { value: CellValue }) {
  if (value === null) return <span className={styles.null}>null</span>;
  return <>{String(value)}</>;
}

type Notice = { kind: "ok" | "error" | "busy"; text: string };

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
 * header or a row number for whole columns / rows (Shift extends), the corner or Ctrl+A for everything.
 * Keyboard: arrows, Shift + arrows, Ctrl + arrows (grid edge), Home / End, Page Up / Page Down, Esc. Ctrl+C
 * copies the selection as tab-separated text (Ctrl+Shift+C with the column names), built by the backend so
 * rows that are not loaded are included.
 */
export function DataTable({ preview, revision }: { preview: DatasetPreview; revision: number }) {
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

  const widths = useMemo(
    () => columns.map((column, index) => columnWidth(column, preview.rows, index)),
    [columns, preview.rows],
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
  const indexWidth = Math.max(56, String(total).length * CHAR_WIDTH + 24);

  const rowVirtualizer = useVirtualizer({
    count: total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    scrollMargin: HEADER_HEIGHT,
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
    };
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  /** Scroll so that a cell is fully visible below the sticky header and right of the row numbers. */
  const reveal = (cell: CellPos) => {
    const element = scrollRef.current;
    if (!element || !element.clientHeight) return;
    const top = HEADER_HEIGHT + cell.row * ROW_HEIGHT;
    if (top < element.scrollTop + HEADER_HEIGHT) element.scrollTop = top - HEADER_HEIGHT;
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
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

  const copy = async (header: boolean) => {
    if (!selection) return;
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
    if (key === "Escape" && selection && (selection.anchor.row !== selection.focus.row || selection.anchor.col !== selection.focus.col)) {
      event.preventDefault();
      event.stopPropagation();
      choose(single(selection.anchor), selection.anchor);
      return;
    }
    if (event.altKey) return;
    const page = Math.max(1, Math.floor(((scrollRef.current?.clientHeight ?? 0) - HEADER_HEIGHT) / ROW_HEIGHT) - 1);
    const next = moveSelection(current, key, { shift: event.shiftKey, ctrl }, total, columns.length, page);
    if (!next) return;
    event.preventDefault();
    choose(next);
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
      setSelection(selectRows(selection.anchor.row, target.row, columns.length));
    }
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
  const wholeRows = rect !== null && rect.left === 0 && rect.right === columns.length - 1;

  let summary = "";
  if (rect && active) {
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
          aria-readonly="true"
          aria-rowcount={total + 1}
          aria-colcount={columns.length + 1}
          aria-activedescendant={activeRendered && active ? cellId(active.row, active.col) : undefined}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerOver={onPointerOver}
          onFocus={(event) => {
            if (event.target === event.currentTarget && !selection && total > 0 && columns.length > 0) {
              setSelection(single({ row: 0, col: 0 }));
            }
          }}
        >
          <thead className={styles.head} style={{ height: HEADER_HEIGHT }}>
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
              const rowMarked = rect !== null && virtual.index >= rect.top && virtual.index <= rect.bottom;
              return (
                <tr
                  key={virtual.key}
                  className={styles.row}
                  style={{ width: rowWidth, height: ROW_HEIGHT, transform: `translateY(${virtual.start - HEADER_HEIGHT}px)` }}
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
                    const selected = rect !== null && inRect(rect, virtual.index, column.index);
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
      </div>
      {total === 0 && <p className={styles.empty}>{t("table.noRows")}</p>}
      {pages.error && (
        <p role="alert" className={styles.windowError}>
          {t("table.windowError")}
        </p>
      )}
    </div>
  );
}
