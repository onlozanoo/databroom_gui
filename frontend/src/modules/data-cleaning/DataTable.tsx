import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useRowPages } from "../../api/datasets";
import type { CellValue, ColumnInfo, DatasetPreview } from "../../api/types";
import styles from "./DataTable.module.css";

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

/**
 * The whole dataset, virtualized on rows and columns: only the visible cells are in the DOM and rows
 * are fetched from the backend in windows of PAGE_ROWS as the user scrolls.
 */
export function DataTable({ preview, revision }: { preview: DatasetPreview; revision: number }) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const total = preview.total_rows;
  const columns = preview.columns;

  const widths = useMemo(
    () => columns.map((column, index) => columnWidth(column, preview.rows, index)),
    [columns, preview.rows],
  );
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

  const header = (column: ColumnInfo) =>
    t("table.missing", {
      count: column.missing,
      value: number.format(column.missing),
      percent: total ? number.format(Math.round((column.missing / total) * 1000) / 10) : "0",
    });

  return (
    <div className={styles.wrapper}>
      <p className={styles.caption} id="table-caption">
        {t("table.complete", { count: total, total: number.format(total) })}
        {" · "}
        {t("table.columns", { count: preview.total_columns, total: number.format(preview.total_columns) })}
      </p>
      <div
        ref={scrollRef}
        className={styles.scroll}
        tabIndex={0}
        role="region"
        aria-labelledby="table-caption"
        data-virtual-scroll=""
      >
        <table
          className={styles.table}
          style={{ width: rowWidth }}
          aria-labelledby="table-caption"
          aria-rowcount={total + 1}
          aria-colcount={columns.length + 1}
        >
          <thead className={styles.head} style={{ height: HEADER_HEIGHT }}>
            <tr className={styles.row} style={{ width: rowWidth }} aria-rowindex={1}>
              <th scope="col" className={styles.index} style={{ width: indexWidth }} aria-colindex={1}>
                <span className="visually-hidden">{t("table.rowNumber")}</span>
              </th>
              {padLeft > 0 && <th aria-hidden="true" role="presentation" style={{ width: padLeft }} />}
              {virtualColumns.map((virtual) => {
                const column = columns[virtual.index];
                return (
                  <th
                    key={virtual.key}
                    scope="col"
                    className={styles.header}
                    style={{ width: virtual.size }}
                    aria-colindex={virtual.index + 2}
                    title={column.name}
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
              return (
                <tr
                  key={virtual.key}
                  className={styles.row}
                  style={{ width: rowWidth, height: ROW_HEIGHT, transform: `translateY(${virtual.start - HEADER_HEIGHT}px)` }}
                  aria-rowindex={virtual.index + 2}
                  aria-busy={row ? undefined : true}
                >
                  <th scope="row" className={styles.index} style={{ width: indexWidth }} aria-colindex={1}>
                    {number.format(virtual.index + 1)}
                  </th>
                  {padLeft > 0 && <td aria-hidden="true" role="presentation" style={{ width: padLeft }} />}
                  {virtualColumns.map((column) => {
                    const value = row ? row[column.index] : undefined;
                    const numeric = typeof value === "number";
                    return (
                      <td
                        key={column.key}
                        className={row ? (numeric ? styles.numeric : undefined) : styles.pending}
                        style={{ width: column.size }}
                        aria-colindex={column.index + 2}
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

