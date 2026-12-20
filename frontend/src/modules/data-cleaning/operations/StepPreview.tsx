import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { AlertTriangle, CheckCircle2 } from "lucide-react";

import { useStepPreview } from "../../../api/datasets";
import { useOperations } from "../../../api/queries";
import type { CellValue, DatasetEntry, StepsCheck, StepTarget } from "../../../api/types";
import { errorText } from "../../../i18n/errors";
import { useSampleText } from "../../../workspace/sampleDraft";
import styles from "./StepPreview.module.css";

interface StepPreviewProps {
  dataset: DatasetEntry;
  operation: string;
  /** Parameters to preview; null while the form is not valid. */
  kwargs: Record<string, unknown> | null;
  /** A new last step (default), or new parameters / a new step at a position of the history. */
  target?: StepTarget;
  /** Report how the following steps behave (editing / inserting); off when they will not run after it. */
  showLater?: boolean;
}

/**
 * Editing or inserting a step: how the steps after it behave with the change, on the same sample. A step
 * that would fail is named; it is kept (and marked) if the change is applied.
 */
function LaterSteps({ later, at }: { later: StepsCheck; at: number }) {
  const { t, i18n } = useTranslation();
  const operations = useOperations(i18n.language);
  const titles = new Map((operations.data ?? []).map((operation) => [operation.name, operation.title]));
  const following = later.steps.filter((check) => check.index > at);
  if (following.length === 0) return null;
  const failing = following.find((check) => check.status === "error");
  if (!failing) {
    return (
      <p className={styles.laterOk}>
        <CheckCircle2 size={14} aria-hidden="true" />
        {t("operations.preview.laterOk", { count: following.length })}
      </p>
    );
  }
  return (
    <div className={styles.laterError}>
      <p className={styles.laterTitle}>
        <AlertTriangle size={14} aria-hidden="true" />
        {t("operations.preview.laterError", {
          n: failing.index + 1,
          title: (failing.function && titles.get(failing.function)) ?? failing.function ?? "?",
        })}
      </p>
      <p className={styles.laterMessage}>{failing.message}</p>
      <p>{t("operations.preview.laterKept")}</p>
    </div>
  );
}

function Cell({ value }: { value: CellValue }) {
  if (value === null) return <span className={styles.null}>null</span>;
  return <>{String(value)}</>;
}

/**
 * Right column of the operation modal: the step run by Core on the first rows of the current state.
 * Always says what it was computed on (exact, or an approximate sample) and never changes the dataset.
 */
export function StepPreview({ dataset, operation, kwargs, target, showLater = true }: StepPreviewProps) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const describe = useSampleText();
  const preview = useStepPreview(dataset, operation, kwargs, target);
  const headingId = useId();
  const data = kwargs ? preview.data : undefined;
  // what it ran on is not every row: the first ones of the dataset, or a dataset that works on a sample
  const part = Boolean(data && (data.sampled || data.dataset_sample));
  const updating = Boolean(kwargs) && (preview.settling || preview.isFetching);
  const count = (key: "rows" | "columns", total: number) =>
    t(`operations.preview.${key}`, { count: total, total: number.format(total) });

  let status: string | null = null;
  if (!kwargs) status = t("operations.preview.incomplete");
  else if (!data && !preview.isError) status = t("operations.preview.loading");
  else if (updating) status = t("operations.preview.updating");

  return (
    <section className={styles.preview} aria-labelledby={headingId} aria-busy={updating}>
      <div className={styles.heading}>
        <h3 id={headingId}>{t("operations.preview.title")}</h3>
        <span className={styles.status} role="status">
          {status}
        </span>
      </div>

      {kwargs && preview.isError && !updating && (
        <p className={styles.error}>{errorText(t, preview.error)}</p>
      )}

      {data && (
        <div className={updating ? styles.stale : undefined}>
          <p className={styles.summary}>
            {t(part ? "operations.preview.sampleResult" : "operations.preview.result", {
              rows: count("rows", data.result_rows),
              columns: count("columns", data.result_columns),
            })}
          </p>
          {data.rows.length > 0 ? (
            <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("operations.preview.tableLabel")}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    {data.columns.map((column) => (
                      <th key={column.name} scope="col">
                        <span className={styles.name}>{column.name}</span>
                        <span className={styles.dtype}>{column.dtype}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {data.columns.map((column, columnIndex) => (
                        <td key={column.name}>
                          <Cell value={row[columnIndex] ?? null} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={styles.empty}>{t("operations.preview.empty")}</p>
          )}
          <p className={part ? styles.approximate : styles.exact}>
            {data.sampled
              ? t("operations.preview.sampled", {
                  sample: number.format(data.sample_rows),
                  total: number.format(data.total_rows),
                })
              : data.dataset_sample
                ? t("operations.preview.wholeSample", { total: number.format(data.total_rows) })
                : t("operations.preview.complete", { total: number.format(data.total_rows) })}
            {data.dataset_sample && ` · ${t("operations.preview.ofSample", { sample: describe(data.dataset_sample) })}`}
          </p>
          {data.result_rows > data.rows.length && data.rows.length > 0 && (
            <p className={styles.limit}>{t("operations.preview.shown", { shown: number.format(data.rows.length) })}</p>
          )}
          {part && !data.row_local && <p className={styles.notice}>{t("operations.preview.global")}</p>}
          {data.inputs_sampled && <p className={styles.notice}>{t("operations.preview.inputSampled")}</p>}
          {showLater && data.later && data.at !== null && data.at !== undefined && <LaterSteps later={data.later} at={data.at} />}
        </div>
      )}
    </section>
  );
}
