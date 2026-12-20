import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { AlertTriangle, CheckCircle2 } from "lucide-react";

import { OWN_FUNCTION, wasStopped } from "../../../api/custom";
import { useStepPreview } from "../../../api/datasets";
import type { CellValue, DatasetEntry, StepsCheck, StepTarget } from "../../../api/types";
import { ReviewButton } from "../../../code/ReviewDialog";
import { errorText } from "../../../i18n/errors";
import { useStepTitle } from "../../../operations/titles";
import { useSampleText } from "../../../workspace/sampleDraft";
import buttons from "../../../ui/buttons.module.css";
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
  /** The change is being made: a preview that was still loading has been stopped. */
  applying?: boolean;
}

/**
 * Editing or inserting a step: how the steps after it behave with the change, on the same sample. A step
 * that would fail is named; it is kept (and marked) if the change is applied.
 */
function LaterSteps({ later, at, dataset, inserted }: {
  later: StepsCheck; at: number; dataset: DatasetEntry; inserted: boolean;
}) {
  const { t } = useTranslation();
  const stepTitle = useStepTitle();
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
          title: stepTitle(dataset.steps[failing.index - (inserted ? 1 : 0)] ?? { function: failing.function ?? "?" }),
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
export function StepPreview({ dataset, operation, kwargs, target, showLater = true, applying = false }: StepPreviewProps) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const describe = useSampleText();
  const preview = useStepPreview(dataset, operation, kwargs, target);
  const headingId = useId();
  const data = kwargs ? preview.data : undefined;
  // what it ran on is not every row: the first ones of the dataset, or a dataset that works on a sample
  const part = Boolean(data && (data.sampled || data.dataset_sample));
  const updating = Boolean(kwargs) && (preview.settling || preview.isFetching);
  // stopped before it ended: there is no result for these parameters (the one shown is of the previous ones)
  const stopped = Boolean(kwargs) && !updating && !preview.isError && (preview.isPending || preview.isPlaceholderData);
  const count = (key: "rows" | "columns", total: number) =>
    t(`operations.preview.${key}`, { count: total, total: number.format(total) });

  let status: string | null = null;
  if (!kwargs) status = t("operations.preview.incomplete");
  else if (stopped) status = applying ? null : t("operations.preview.stopped");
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
        <div className={styles.error}>
          <p>{errorText(t, preview.error)}</p>
          <ReviewButton error={preview.error} />
        </div>
      )}
      {!updating && !applying && (stopped || (kwargs && wasStopped(preview.error))) && (
        <button type="button" className={`${buttons.button} ${styles.again}`} onClick={() => void preview.refetch()}>
          {t("operations.preview.again")}
        </button>
      )}

      {data && (
        <div className={updating || stopped ? styles.stale : undefined}>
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
          {part && !data.row_local && (
            <p className={styles.notice}>
              {t(operation === OWN_FUNCTION ? "own.previewUnknown" : "operations.preview.global")}
            </p>
          )}
          {data.inputs_sampled && <p className={styles.notice}>{t("operations.preview.inputSampled")}</p>}
          {showLater && data.later && data.at !== null && data.at !== undefined && (
            <LaterSteps later={data.later} at={data.at} dataset={dataset} inserted={data.mode === "insert"} />
          )}
        </div>
      )}
    </section>
  );
}
