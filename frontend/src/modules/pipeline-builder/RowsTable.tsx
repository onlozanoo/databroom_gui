/** Rows of a table, a page at a time. */
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import type { RunRows } from "../../api/workflowRuns";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import styles from "./Results.module.css";

export const PAGE = 100;

/** They were there when the run ended, and are not any more. */
export const isNotKept = (error: unknown) => error instanceof ApiError && error.code === "workflow_not_kept";

export const Waiting = ({ text }: { text: string }) => <p role="status" className={styles.empty}>{text}…</p>;

export function RowsTable({ query, offset, onOffset, label, again }: {
  query: UseQueryResult<RunRows>;
  offset: number;
  onOffset: (offset: number) => void;
  label: string;
  /** What is shown when the rows are not kept any more. */
  again: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const total = query.data?.total ?? 0;
  // a new run can give fewer rows
  useEffect(() => {
    if (query.data && offset > 0 && offset >= total) onOffset(0);
  }, [query.data, offset, onOffset, total]);
  if (isNotKept(query.error)) return again;
  if (query.isError) return <p role="alert" className={styles.problem}>{errorText(t, query.error)}</p>;
  if (!query.data) return <Waiting text={t("common.loading").replace(/…$/, "")} />;
  const { columns, rows } = query.data;
  const from = query.data.offset;
  return (
    <>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={label}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col"><span className="visually-hidden">{t("pipeline.rowNumber")}</span></th>
              {columns.map((column, index) => (
                <th key={index} scope="col">{column.name} <span className={styles.dtype}>{column.dtype}</span></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                <th scope="row">{number.format(from + index + 1)}</th>
                {row.map((value, column) => (
                  <td key={column}>{value === null ? <span className={styles.null}>null</span> : String(value)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > PAGE && (
        <div className={styles.pages}>
          <button type="button" className={buttons.button} disabled={offset === 0} onClick={() => onOffset(offset - PAGE)}>
            {t("pipeline.previousRows")}
          </button>
          <span role="status">
            {t("pipeline.rowsShown", {
              from: number.format(from + 1), to: number.format(from + rows.length), total: number.format(total),
            })}
          </span>
          <button
            type="button"
            className={buttons.button}
            disabled={offset + PAGE >= total}
            onClick={() => onOffset(offset + PAGE)}
          >
            {t("pipeline.nextRows")}
          </button>
        </div>
      )}
    </>
  );
}
