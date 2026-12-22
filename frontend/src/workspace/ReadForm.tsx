import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ENCODINGS, useImportPreview, type ImportOptions, type ReadTarget } from "../api/datasets";
import { useCountRows } from "../api/samples";
import type { CellValue, EngineChoice } from "../api/types";
import { RunningFunctions } from "../code/RunningFunctions";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import forms from "../ui/forms.module.css";
import styles from "./ImportDialog.module.css";
import { newSeed, readDraft, type SampleDraft } from "./sampleDraft";
import { SampleRows } from "./SampleRows";
import { ENGINES } from "./store";

const SEPARATORS = [
  { value: ",", key: "import.sepComma" },
  { value: ";", key: "import.sepSemicolon" },
  { value: "\t", key: "import.sepTab" },
  { value: "|", key: "import.sepPipe" },
] as const;
const CUSTOM = "custom";

/** A typed separator: one symbol (not a letter, digit, quote or space), or ``\t`` for tab. Null when invalid. */
export function parseSeparator(text: string): string | null {
  const value = text === "\\t" ? "\t" : text;
  if (value.length !== 1) return null;
  if (value === "\t") return value;
  if (/[\p{L}\p{N}\s"']/u.test(value)) return null;
  return value;
}

/** The separator written in a form (``""``: the one of the extension); null when it is not valid. */
export const separatorOf = (text: string): string | null => (text === "" || isKnown(text) ? text : parseSeparator(text));

/** The options a file of ``fileType`` is read with, as the API takes them; null when they are not valid yet. */
export function readOptionsOf(
  fileType: string | undefined,
  { separator, encoding, sheet }: { separator: string | null; encoding: string; sheet: string },
  trusted: boolean,
): ImportOptions | null {
  if (fileType === "csv") {
    return separator === null ? null : { ...(separator ? { sep: separator } : {}), ...(encoding ? { encoding } : {}) };
  }
  if (fileType === "excel" && sheet) return { sheet };
  if (fileType === "pickle") return trusted ? { trusted } : null;
  return {};
}

const isKnown = (value: string) => SEPARATORS.some((option) => option.value === value);

/** How the form starts. ``sample`` null: not chosen, which means the rows the app suggests for a new file or, with
 *  ``everyRow``, all of them (a dataset that works on every row). */
export interface ReadStart {
  sep?: string;
  encoding?: string;
  sheet?: string;
  engine: EngineChoice;
  sample: SampleDraft | null;
  everyRow?: boolean;
}

/**
 * The state of the read options of a file (separator, encoding, sheet, rows and engine) with the preview of its first
 * rows and the count of its rows, both requested again when the options settle. ``target`` null: nothing is read yet.
 * ``trusted``: of a pickle file, which is not read without it. ``shared``: the options are of several files and
 * ``target`` is only the one previewed: its rows are not counted, and by default each file opens with the rows the app
 * suggests for it.
 */
export function useReadForm(
  target: ReadTarget | null, fileType: string | undefined, start: ReadStart, trusted = false, shared = false,
) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const startSep = start.sep ?? "";
  const [sepChoice, setSepChoice] = useState(startSep === "" || isKnown(startSep) ? startSep : CUSTOM);
  const [customSep, setCustomSep] = useState(startSep === "" || isKnown(startSep) ? "" : startSep.trim());
  const [encoding, setEncoding] = useState(start.encoding ?? "");
  const [sheet, setSheetValue] = useState(start.sheet ?? "");
  const [engine, setEngine] = useState<EngineChoice>(start.engine);
  const [draft, setDraft] = useState<SampleDraft | null>(start.sample); // null = not chosen
  const [suggestedSeed] = useState(newSeed);

  const isText = fileType === "csv";
  const isExcel = fileType === "excel";
  const isPickle = fileType === "pickle";
  const separator = sepChoice === CUSTOM ? parseSeparator(customSep) : sepChoice;
  const options = readOptionsOf(fileType, { separator, encoding, sheet }, trusted);
  const preview = useImportPreview(target, options);
  const data = options ? preview.data : undefined;
  const updating = options !== null && (preview.settling || preview.isFetching);
  const count = useCountRows(shared ? null : target, options);
  // While the file is counted again with other options its last count stays, except for another sheet (other rows)
  const counting = (count.settling || count.isFetching) && (!count.data || isExcel);
  const total = counting ? null : (count.data?.rows ?? null);
  const suggested = total && number.format(start.everyRow ? total : (count.data?.sample_rows ?? total));
  const sample: SampleDraft = draft ?? { text: suggested || t("sample.all"), take: "first", seed: suggestedSeed };
  const request = counting ? null : readDraft(sample, total, t("sample.all"));
  const ready = options !== null && (counting || request !== null);

  return {
    shared, isText, isExcel, isPickle, options, preview, data, updating, count, counting, total, sample, draft, request, ready,
    sepChoice, setSepChoice, customSep, setCustomSep, separator, encoding, setEncoding, sheet, engine, setEngine,
    setDraft,
    setSheet: (value: string) => {
      setSheetValue(value);
      setDraft(null); // another sheet has other rows
    },
    /** Use a separator found in the file (a known one, or typed as a custom one). */
    applySeparator: (value: string) => {
      setSepChoice(isKnown(value) ? value : CUSTOM);
      setCustomSep(isKnown(value) ? "" : value === "\t" ? "\\t" : value);
    },
    /** Start again from other options. */
    restart: (next: ReadStart) => {
      const sep = next.sep ?? "";
      setSepChoice(sep === "" || isKnown(sep) ? sep : CUSTOM);
      setCustomSep(sep === "" || isKnown(sep) ? "" : sep.trim());
      setEncoding(next.encoding ?? "");
      setSheetValue(next.sheet ?? "");
      setEngine(next.engine);
      setDraft(next.sample);
    },
    /** Back to the defaults, for another file. */
    reset: () => {
      setSepChoice("");
      setCustomSep("");
      setEncoding("");
      setSheetValue("");
      setDraft(null);
    },
  };
}

export type ReadForm = ReturnType<typeof useReadForm>;

/** The fields of the read options: separator and encoding (delimited text), sheet (Excel), rows and engine. */
export function ReadFields({ form }: { form: ReadForm }) {
  const { t } = useTranslation();
  const { data } = form;
  return (
    <>
      {form.isText && (
        <>
          <div className={forms.field}>
            <label className={forms.label} htmlFor="import-sep">
              {t("import.separator")}
            </label>
            <select
              id="import-sep"
              className={forms.input}
              value={form.sepChoice}
              onChange={(event) => form.setSepChoice(event.target.value)}
            >
              <option value="">{t("import.sepDefault")}</option>
              {SEPARATORS.map((option) => (
                <option key={option.key} value={option.value}>
                  {t(option.key)}
                </option>
              ))}
              <option value={CUSTOM}>{t("import.sepCustom")}</option>
            </select>
            {form.sepChoice === "" && <p className={forms.hint}>{t("import.sepHint")}</p>}
          </div>
          {form.sepChoice === CUSTOM && (
            <div className={forms.field}>
              <label className={forms.label} htmlFor="import-sep-custom">
                {t("import.sepCustomLabel")}
              </label>
              <input
                id="import-sep-custom"
                className={`${forms.input} ${styles.short}`}
                value={form.customSep}
                maxLength={2}
                placeholder="~"
                aria-invalid={form.customSep !== "" && form.separator === null}
                onChange={(event) => form.setCustomSep(event.target.value)}
              />
              <p className={form.customSep !== "" && form.separator === null ? forms.error : forms.hint}>
                {t("import.sepCustomHint")}
              </p>
            </div>
          )}
          <div className={forms.field}>
            <label className={forms.label} htmlFor="import-encoding">
              {t("import.encoding")}
            </label>
            <select
              id="import-encoding"
              className={forms.input}
              value={form.encoding}
              onChange={(event) => form.setEncoding(event.target.value)}
            >
              <option value="">{t("import.encodingDefault")}</option>
              {ENCODINGS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            {form.encoding === "" && <p className={forms.hint}>{t("import.encodingHint")}</p>}
          </div>
        </>
      )}

      {form.isExcel && (
        <div className={forms.field}>
          <label className={forms.label} htmlFor="import-sheet">
            {t("import.sheet")}
          </label>
          <select id="import-sheet" className={forms.input} value={form.sheet}
            onChange={(event) => form.setSheet(event.target.value)}
          >
            <option value="">{t("import.sheetFirst")}</option>
            {/* the sheet chosen is listed while the preview that names the sheets loads */}
            {[...new Set([...(form.sheet ? [form.sheet] : []), ...(data?.sheets ?? [])])].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
      )}

      {form.shared && (
        <div className={forms.field}>
          <label className={forms.label} htmlFor="import-rows">
            {t("importFolder.rows")}
          </label>
          <select
            id="import-rows"
            className={forms.input}
            value={form.draft ? "choose" : "auto"}
            onChange={(event) => form.setDraft(event.target.value === "auto" ? null : form.sample)}
          >
            <option value="auto">{t("importFolder.rowsAuto")}</option>
            <option value="choose">{t("importFolder.rowsChoose")}</option>
          </select>
          {!form.draft && <p className={forms.hint}>{t("importFolder.rowsAutoHint")}</p>}
        </div>
      )}
      {(!form.shared || form.draft) && (
        <SampleRows
          total={form.total}
          value={form.sample}
          onChange={form.setDraft}
          counting={form.counting}
          each={form.shared}
        />
      )}

      <div className={forms.field}>
        <label className={forms.label} htmlFor="import-engine">
          {t("settings.engineShort")}
        </label>
        <select
          id="import-engine"
          className={forms.input}
          value={form.engine}
          onChange={(event) => form.setEngine(event.target.value as EngineChoice)}
        >
          {ENGINES.map((value) => (
            <option key={value} value={value}>
              {t(`engine.${value}`)}
            </option>
          ))}
        </select>
        <p className={forms.hint}>{t(`engine.hint_${form.engine}`)}</p>
      </div>
    </>
  );
}

/** The name of a separator: "Semicolon (;)". */
export function useSeparatorLabel() {
  const { t } = useTranslation();
  return (value: string) => {
    const known = SEPARATORS.find((option) => option.value === value);
    return known ? t(known.key) : `«${value}»`;
  };
}

function Cell({ value }: { value: CellValue }) {
  if (value === null) return <span className={styles.null}>null</span>;
  return <>{String(value)}</>;
}

/**
 * The first rows of the file as the form reads it, with what the preview found: the separator detected, columns of a
 * pickle that are text, or why the file cannot be read (``onOpenAgain``: read a pickle again after an error).
 * ``suggest`` false: the options are not the form's to change, so it does not offer the separator detected.
 */
export function FilePreview(
  { form, onOpenAgain, suggest: offer = true }: { form: ReadForm; onOpenAgain?: () => void; suggest?: boolean },
) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const headingId = useId();
  const { data, preview, options, updating } = form;

  const separatorLabel = useSeparatorLabel();
  const detected = data?.detected_separator;
  const suggest = offer && form.isText && form.sepChoice === "" && detected && detected !== data?.separator;
  let status: string | null = null;
  if (!options) status = t(form.isPickle ? "import.previewUntrusted" : "import.previewWaiting");
  else if (!data && !preview.isError) status = t("import.previewLoading");
  else if (updating) status = t("import.previewUpdating");

  return (
    <section className={styles.preview} aria-labelledby={headingId} aria-busy={updating}>
      <div className={styles.heading}>
        <h3 id={headingId}>{t("import.previewTitle")}</h3>
        <span className={styles.status} role="status">
          {status}
        </span>
      </div>
      {form.isPickle && (
        <p className={styles.opening}>
          <RunningFunctions />
        </p>
      )}
      {options && preview.isError && !updating && (
        <div className={styles.error}>
          <p>{errorText(t, preview.error)}</p>
          {form.isPickle && onOpenAgain && (
            <button
              type="button"
              className={buttons.button}
              onClick={() => {
                onOpenAgain();
                void preview.refetch();
                void form.count.refetch();
              }}
            >
              {t("import.openAgain")}
            </button>
          )}
        </div>
      )}
      {suggest && (
        <p className={styles.notice}>
          {t("import.detected", { separator: separatorLabel(detected) })}{" "}
          <button type="button" className={buttons.button} onClick={() => form.applySeparator(detected)}>
            {t("import.useDetected")}
          </button>
        </p>
      )}
      {data?.as_text && data.as_text.length > 0 && (
        <p className={styles.notice}>
          {t("import.asText", { count: data.as_text.length, columns: data.as_text.join(", ") })}
        </p>
      )}
      {data && (
        <div className={updating ? styles.stale : undefined}>
          <p className={styles.summary}>
            {t(data.shown_rows < data.limit ? "import.previewAll" : "import.previewFirst", {
              count: data.shown_rows,
              rows: number.format(data.shown_rows),
              columns: t("table.columns", { count: data.columns.length, total: number.format(data.columns.length) }),
            })}
          </p>
          {data.rows.length > 0 ? (
            <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("import.previewTable")}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    {data.columns.map((column, index) => (
                      <th key={`${index}-${column}`} scope="col">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {data.columns.map((column, columnIndex) => (
                        <td key={`${columnIndex}-${column}`}>
                          <Cell value={row[columnIndex] ?? null} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={styles.empty}>{t("import.previewEmpty")}</p>
          )}
        </div>
      )}
    </section>
  );
}
