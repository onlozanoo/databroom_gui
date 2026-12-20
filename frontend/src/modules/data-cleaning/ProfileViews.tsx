import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useDatasetProfile } from "../../api/datasets";
import type { CellValue, ColumnProfile, DatasetPreview, DatasetProfile, SampleStatus } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { formatPercent, formatSize } from "../../ui/format";
import { useSampleText } from "../../workspace/sampleDraft";
import { editText } from "./cellText";
import styles from "./Profile.module.css";

interface ViewProps {
  preview: DatasetPreview;
  /** Identifies the state shown (the preview's fetch time), like the table's row windows. */
  revision: number;
  /** The dataset works on these rows of its file: the figures are approximate. */
  sample?: SampleStatus | null;
}

const NONE = "—";

/** Formatters in the app's language shared by both views. */
function useFormats() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const number = new Intl.NumberFormat(locale);
  return {
    number: (value: number) => number.format(value),
    percent: (value: number) => formatPercent(value, locale),
    size: (value: number) => formatSize(value, locale),
    /** Means keep two decimals; small ones keep three significant digits instead of becoming 0. */
    mean: (value: CellValue) => {
      if (value === null) return NONE;
      if (typeof value !== "number") return String(value);
      const digits = Math.abs(value) >= 1 || value === 0 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 };
      return new Intl.NumberFormat(locale, digits).format(value);
    },
    /** Values written as the table writes them (numbers with at most ten decimals). */
    value: (value: CellValue) => {
      if (value === null) return NONE;
      if (value === "") return t("profile.emptyText");
      if (typeof value === "number" && !Number.isInteger(value)) {
        return editText(Number(value.toFixed(10)) || Number(value.toPrecision(3)));
      }
      return editText(value);
    },
    missing: (column: ColumnProfile) =>
      column.missing ? `${number.format(column.missing)} (${formatPercent(column.missing_percent, locale)})` : "0",
    unique: (column: ColumnProfile) => (column.unique === null ? NONE : number.format(column.unique)),
  };
}

/** Asks for the profile of the state shown and says on how many rows it was computed: all the rows loaded, which are
 *  some of the file's in a dataset that works on a sample. */
function WithProfile({ preview, revision, sample, children }: ViewProps & { children: (profile: DatasetProfile) => ReactNode }) {
  const { t } = useTranslation();
  const format = useFormats();
  const describe = useSampleText();
  const profile = useDatasetProfile(preview, revision);
  if (profile.isError) {
    return (
      <div role="alert" className={styles.problem}>
        <p className={styles.problemTitle}>{t("profile.error")}</p>
        <p>{errorText(t, profile.error)}</p>
        <button type="button" className={buttons.button} onClick={() => void profile.refetch()}>
          {t("profile.retry")}
        </button>
      </div>
    );
  }
  if (!profile.data) {
    return (
      <p role="status" className={styles.state}>
        <LoaderCircle size={14} aria-hidden="true" />
        {t("profile.computing", { count: preview.total_rows, total: format.number(preview.total_rows) })}
      </p>
    );
  }
  return (
    <>
      <p className={styles.basis}>
        {sample
          ? t("profile.basisSample", {
              count: profile.data.rows, total: format.number(profile.data.rows), sample: describe(sample),
            })
          : t("profile.basis", { count: profile.data.rows, total: format.number(profile.data.rows) })}
      </p>
      {children(profile.data)}
    </>
  );
}

function ColumnType({ column }: { column: ColumnProfile }) {
  const { t } = useTranslation();
  return (
    <>
      {t(`profile.category_${column.category}`)} <span className={styles.dtype}>{column.dtype}</span>
    </>
  );
}

function Unique({ column }: { column: ColumnProfile }) {
  const { t } = useTranslation();
  const format = useFormats();
  return <td className={styles.numeric} title={column.unique === null ? t("profile.notComparable") : undefined}>{format.unique(column)}</td>;
}

/**
 * What a column's values look like: minimum, maximum and mean of numbers and dates, or the most frequent
 * values (with their number of rows) of the rest, across the same three table columns.
 */
function Values({ column }: { column: ColumnProfile }) {
  const { t } = useTranslation();
  const format = useFormats();
  if (column.top.length === 0) {
    return (
      <>
        <td className={styles.value}>{format.value(column.min)}</td>
        <td className={styles.value}>{format.value(column.max)}</td>
        <td className={styles.value}>{format.mean(column.mean)}</td>
      </>
    );
  }
  if (column.top[0].count === 1) {
    return <td colSpan={3} className={styles.muted}>{t("profile.noRepeated")}</td>;
  }
  return (
    <td colSpan={3}>
      <div className={styles.top}>
        <span className={styles.muted}>{t("profile.top")}</span>
        <ul>
          {column.top.map((item, index) => (
            <li key={index} title={format.value(item.value)}>
              <span className={styles.topValue}>{format.value(item.value)}</span>{" "}
              <span className={styles.muted}>({format.number(item.count)})</span>
            </li>
          ))}
        </ul>
      </div>
    </td>
  );
}

/** Profile tab: figures of the whole dataset and basic statistics of each column. */
export function ProfileView(props: ViewProps) {
  const { t } = useTranslation();
  const format = useFormats();
  return (
    <WithProfile {...props}>
      {(profile) => {
        const figures: [string, string][] = [
          ["rows", format.number(profile.rows)],
          ["columns", format.number(profile.total_columns)],
          ["missing", profile.missing
            ? `${format.number(profile.missing)} (${format.percent(profile.missing_percent)})` : "0"],
          ["duplicates", profile.duplicate_rows === null ? NONE : format.number(profile.duplicate_rows)],
          ["memory", format.size(profile.memory_bytes)],
        ];
        return (
          <>
            <dl className={styles.figures} aria-label={t("profile.summary")}>
              {figures.map(([key, value]) => (
                <div key={key} className={styles.figure}>
                  <dt>{t(`profile.figure_${key}`)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("profile.columnsTable")}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t("profile.column")}</th>
                    <th scope="col">{t("profile.type")}</th>
                    <th scope="col" className={styles.numeric}>{t("profile.missing")}</th>
                    <th scope="col" className={styles.numeric}>{t("profile.unique")}</th>
                    <th scope="col" className={styles.numeric}>{t("profile.min")}</th>
                    <th scope="col" className={styles.numeric}>{t("profile.max")}</th>
                    <th scope="col" className={styles.numeric}>{t("profile.mean")}</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.columns.map((column, index) => (
                    <tr key={index}>
                      <th scope="row" title={column.name}>{column.name}</th>
                      <td><ColumnType column={column} /></td>
                      <td className={styles.numeric}>{format.missing(column)}</td>
                      <Unique column={column} />
                      <Values column={column} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        );
      }}
    </WithProfile>
  );
}

/** Schema tab: position, name, type, missing and distinct values of each column. */
export function SchemaView(props: ViewProps) {
  const { t } = useTranslation();
  const format = useFormats();
  return (
    <WithProfile {...props}>
      {(profile) => (
        <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("profile.schemaTable")}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("profile.column")}</th>
                <th scope="col" className={styles.numeric}>{t("profile.position")}</th>
                <th scope="col">{t("profile.type")}</th>
                <th scope="col" className={styles.numeric}>{t("profile.missing")}</th>
                <th scope="col" className={styles.numeric}>{t("profile.unique")}</th>
              </tr>
            </thead>
            <tbody>
              {profile.columns.map((column, index) => (
                <tr key={index}>
                  <th scope="row" title={column.name}>{column.name}</th>
                  <td className={styles.numeric}>{format.number(index + 1)}</td>
                  <td><ColumnType column={column} /></td>
                  <td className={styles.numeric}>{format.missing(column)}</td>
                  <Unique column={column} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </WithProfile>
  );
}
