import { tableFeatures, useTable, type ColumnDef } from "@tanstack/react-table";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { CellValue, DatasetPreview } from "../../api/types";
import styles from "./DataTable.module.css";

const features = tableFeatures({});
type Row = CellValue[];

function Cell({ value }: { value: CellValue }) {
  if (value === null) return <span className={styles.null}>null</span>;
  return <>{String(value)}</>;
}

/** Basic read-only table (v0.1): the first rows of the dataset, with column type and missing values. */
export function DataTable({ preview }: { preview: DatasetPreview }) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);

  const columns = useMemo<ColumnDef<typeof features, Row, unknown>[]>(
    () =>
      preview.columns.map((_, index) => ({
        id: `c${index}`,
        accessorFn: (row: Row) => row[index],
      })),
    [preview.columns],
  );
  const table = useTable({ features, columns, data: preview.rows });
  const total = preview.total_rows;

  return (
    <div className={styles.wrapper}>
      <p className={styles.caption} id="table-caption">
        {preview.shown_rows < total
          ? t("table.partial", { shown: number.format(preview.shown_rows), total: number.format(total) })
          : t("table.complete", { count: total, total: number.format(total) })}
        {" · "}
        {t("table.columns", { count: preview.total_columns, total: number.format(preview.total_columns) })}
      </p>
      <div className={styles.scroll} tabIndex={0} role="region" aria-labelledby="table-caption">
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.index}>
                <span className="visually-hidden">{t("table.rowNumber")}</span>
              </th>
              {preview.columns.map((column, index) => (
                <th key={`c${index}`} scope="col" className={styles.header}>
                  <span className={styles.name}>{column.name}</span>
                  <span className={styles.dtype}>{column.dtype}</span>
                  <span className={column.missing ? styles.missing : styles.complete}>
                    {t("table.missing", {
                      count: column.missing,
                      value: number.format(column.missing),
                      percent: total ? number.format(Math.round((column.missing / total) * 1000) / 10) : "0",
                    })}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id}>
                <th scope="row" className={styles.index}>
                  {number.format(row.index + 1)}
                </th>
                {row.getAllCells().map((cell) => {
                  const value = cell.getValue() as CellValue;
                  return (
                    <td key={cell.id} className={typeof value === "number" ? styles.numeric : undefined}>
                      <Cell value={value} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total === 0 && <p className={styles.empty}>{t("table.noRows")}</p>}
    </div>
  );
}
