import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ENCODINGS, useImportDataset, useImportPreview, type ImportOptions } from "../api/datasets";
import { useCountRows } from "../api/samples";
import type { CellValue, DataFileEntry, EngineChoice } from "../api/types";
import { RunningFunctions } from "../code/RunningFunctions";
import { errorText } from "../i18n/errors";
import { FolderBrowser } from "../projects/FolderBrowser";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import styles from "./ImportDialog.module.css";
import { newSeed, readDraft, type SampleDraft } from "./sampleDraft";
import { SampleRows } from "./SampleRows";
import { ENGINES, useWorkspaceDialogs } from "./store";
import workspace from "./Workspace.module.css";

const SEPARATORS = [
  { value: ",", key: "import.sepComma" },
  { value: ";", key: "import.sepSemicolon" },
  { value: "\t", key: "import.sepTab" },
  { value: "|", key: "import.sepPipe" },
] as const;
const CUSTOM = "custom";

function stem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/** A typed separator: one symbol (not a letter, digit, quote or space), or ``\t`` for tab. Null when invalid. */
export function parseSeparator(text: string): string | null {
  const value = text === "\\t" ? "\t" : text;
  if (value.length !== 1) return null;
  if (value === "\t") return value;
  if (/[\p{L}\p{N}\s"']/u.test(value)) return null;
  return value;
}

function Cell({ value }: { value: CellValue }) {
  if (value === null) return <span className={styles.null}>null</span>;
  return <>{String(value)}</>;
}

/**
 * Import a data file in two steps: choose it in the folder browser, then set how Core reads it (separator,
 * encoding, sheet) and which of its rows to work on (all of them unless the file is very large) while a preview of
 * its first rows shows the result. The rows are counted meanwhile; Import does not wait for it. Nothing is added
 * until Import. A pickle file can run code when it is opened: it is not read until the user says they trust it.
 */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { importFolder, setImportFolder, defaultEngine } = useWorkspaceDialogs();
  const importDataset = useImportDataset();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const headingId = useId();
  const [folder, setFolder] = useState<string | null>(importFolder);
  const [file, setFile] = useState<DataFileEntry | null>(null);
  const [configuring, setConfiguring] = useState(false);
  const [name, setName] = useState("");
  const [copy, setCopy] = useState(false);
  const [sepChoice, setSepChoice] = useState("");
  const [customSep, setCustomSep] = useState("");
  const [encoding, setEncoding] = useState("");
  const [sheet, setSheet] = useState("");
  const [engine, setEngine] = useState<EngineChoice>(defaultEngine);
  const [trusted, setTrusted] = useState(false);
  const [draft, setDraft] = useState<SampleDraft | null>(null); // null = not touched: what the app suggests
  const [suggestedSeed] = useState(newSeed);

  const isText = file?.file_type === "csv";
  const isExcel = file?.file_type === "excel";
  const isPickle = file?.file_type === "pickle";
  const separator = sepChoice === CUSTOM ? parseSeparator(customSep) : sepChoice;
  let options: ImportOptions | null = {};
  if (isText) {
    options = separator === null ? null : { ...(separator ? { sep: separator } : {}), ...(encoding ? { encoding } : {}) };
  } else if (isExcel && sheet) {
    options = { sheet };
  } else if (isPickle) {
    options = trusted ? { trusted } : null;
  }
  const preview = useImportPreview(configuring && file ? file.path : null, options);
  const data = options ? preview.data : undefined;
  const updating = options !== null && (preview.settling || preview.isFetching);
  const count = useCountRows(configuring && file ? file.path : null, options);
  // While the file is counted again with other options its last count stays, except for another sheet (other rows)
  const counting = (count.settling || count.isFetching) && (!count.data || isExcel);
  const total = counting ? null : (count.data?.rows ?? null);
  const suggested = total && number.format(count.data?.sample_rows ?? total);
  const sample: SampleDraft = draft ?? { text: suggested || t("sample.all"), take: "first", seed: suggestedSeed };
  const request = counting ? null : readDraft(sample, total, t("sample.all"));
  const ready = options !== null && (counting || request !== null);

  const choose = (entry: DataFileEntry | null) => {
    setFile(entry);
    setSepChoice("");
    setCustomSep("");
    setEncoding("");
    setSheet("");
    setTrusted(false);
    setDraft(null);
    importDataset.reset();
  };

  const configure = (entry: DataFileEntry | null = file) => {
    if (!entry) return;
    setFile(entry);
    setConfiguring(true);
  };

  const submit = async () => {
    if (!file || !ready || importDataset.isPending) return;
    try {
      await importDataset.mutateAsync({ path: file.path, copy, name: name.trim() || stem(file.name), engine, ...options,
                                        // not touched: the backend opens the rows it suggested
                                        ...(draft && request ? { sample: request } : {}) });
      onClose();
    } catch {
      // shown below from importDataset.error
    }
  };

  const separatorLabel = (value: string) => {
    const known = SEPARATORS.find((option) => option.value === value);
    return known ? t(known.key) : `«${value}»`;
  };
  const applySeparator = (value: string) => {
    const known = SEPARATORS.some((option) => option.value === value);
    setSepChoice(known ? value : CUSTOM);
    setCustomSep(known ? "" : value === "\t" ? "\\t" : value);
  };

  if (!configuring) {
    return (
      <Dialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t("import.title")}
        description={t("import.intro")}
        width={760}
        footer={
          <>
            <button type="button" className={buttons.button} onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="button" className={buttons.primary} disabled={!file} onClick={() => configure()}>
              {t("import.next")}
            </button>
          </>
        }
      >
        <FolderBrowser
          path={folder}
          mode="file"
          onNavigate={setFolder}
          onListing={(listing) => setImportFolder(listing.path)}
          selectedFile={file?.path ?? null}
          onSelectFile={choose}
          onActivateFile={(entry) => {
            if (entry.path !== file?.path) choose(entry);
            configure(entry);
          }}
        />
        {file && <p className={`${forms.hint} ${forms.path}`}>{file.path}</p>}
      </Dialog>
    );
  }

  const detected = data?.detected_separator;
  const suggest = isText && sepChoice === "" && detected && detected !== data?.separator;
  let status: string | null = null;
  if (!options) status = t(isPickle ? "import.previewUntrusted" : "import.previewWaiting");
  else if (!data && !preview.isError) status = t("import.previewLoading");
  else if (updating) status = t("import.previewUpdating");

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("import.configureTitle", { file: file!.name })}
      description={t("import.configureIntro")}
      width={960}
      footer={
        <>
          <button type="button" className={`${buttons.button} ${styles.back}`} onClick={() => setConfiguring(false)}>
            {t("import.back")}
          </button>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!ready || importDataset.isPending}
            onClick={() => void submit()}
          >
            {importDataset.isPending ? t("import.importing") : t("import.action")}
          </button>
        </>
      }
    >
      {isPickle && (
        <div className={styles.trust}>
          <p>{t("import.pickleWarning")}</p>
          <label className={workspace.check}>
            <input
              type="checkbox"
              checked={trusted}
              disabled={importDataset.isPending}
              onChange={(event) => {
                setTrusted(event.target.checked);
                importDataset.reset();
              }}
            />
            <span>{t("import.trust")}</span>
          </label>
          <p className={forms.hint}>{t("import.pickleHint")}</p>
        </div>
      )}
      <div className={styles.layout}>
        <form
          className={styles.options}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className={forms.field}>
            <label className={forms.label} htmlFor="import-name">
              {t("import.name")}
            </label>
            <input
              id="import-name"
              className={forms.input}
              value={name}
              placeholder={stem(file!.name)}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          {isText && (
            <>
              <div className={forms.field}>
                <label className={forms.label} htmlFor="import-sep">
                  {t("import.separator")}
                </label>
                <select
                  id="import-sep"
                  className={forms.input}
                  value={sepChoice}
                  onChange={(event) => setSepChoice(event.target.value)}
                >
                  <option value="">{t("import.sepDefault")}</option>
                  {SEPARATORS.map((option) => (
                    <option key={option.key} value={option.value}>
                      {t(option.key)}
                    </option>
                  ))}
                  <option value={CUSTOM}>{t("import.sepCustom")}</option>
                </select>
                {sepChoice === "" && <p className={forms.hint}>{t("import.sepHint")}</p>}
              </div>
              {sepChoice === CUSTOM && (
                <div className={forms.field}>
                  <label className={forms.label} htmlFor="import-sep-custom">
                    {t("import.sepCustomLabel")}
                  </label>
                  <input
                    id="import-sep-custom"
                    className={`${forms.input} ${styles.short}`}
                    value={customSep}
                    maxLength={2}
                    placeholder="~"
                    aria-invalid={customSep !== "" && separator === null}
                    onChange={(event) => setCustomSep(event.target.value)}
                  />
                  <p className={customSep !== "" && separator === null ? forms.error : forms.hint}>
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
                  value={encoding}
                  onChange={(event) => setEncoding(event.target.value)}
                >
                  <option value="">{t("import.encodingDefault")}</option>
                  {ENCODINGS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
                {encoding === "" && <p className={forms.hint}>{t("import.encodingHint")}</p>}
              </div>
            </>
          )}

          {isExcel && (
            <div className={forms.field}>
              <label className={forms.label} htmlFor="import-sheet">
                {t("import.sheet")}
              </label>
              <select id="import-sheet" className={forms.input} value={sheet}
                onChange={(event) => {
                  setSheet(event.target.value);
                  setDraft(null); // another sheet has other rows
                }}
              >
                <option value="">{t("import.sheetFirst")}</option>
                {(data?.sheets ?? []).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          )}

          <SampleRows total={total} value={sample} onChange={setDraft} counting={counting} />

          <div className={forms.field}>
            <label className={forms.label} htmlFor="import-engine">
              {t("settings.engineShort")}
            </label>
            <select
              id="import-engine"
              className={forms.input}
              value={engine}
              onChange={(event) => setEngine(event.target.value as EngineChoice)}
            >
              {ENGINES.map((value) => (
                <option key={value} value={value}>
                  {t(`engine.${value}`)}
                </option>
              ))}
            </select>
            <p className={forms.hint}>{t(`engine.hint_${engine}`)}</p>
          </div>

          {!isPickle && (
            <label className={workspace.check}>
              <input type="checkbox" checked={copy} onChange={(event) => setCopy(event.target.checked)} />
              <span>
                {t("import.copy")}
                <span className={forms.hint}> {t(copy ? "import.copyHint" : "import.linkHint")}</span>
              </span>
            </label>
          )}
        </form>

        <section className={styles.preview} aria-labelledby={headingId} aria-busy={updating}>
          <div className={styles.heading}>
            <h3 id={headingId}>{t("import.previewTitle")}</h3>
            <span className={styles.status} role="status">
              {status}
            </span>
          </div>
          {isPickle && (
            <p className={styles.opening}>
              <RunningFunctions />
            </p>
          )}
          {options && preview.isError && !updating && (
            <div className={styles.error}>
              <p>{errorText(t, preview.error)}</p>
              {isPickle && (
                <button
                  type="button"
                  className={buttons.button}
                  onClick={() => {
                    importDataset.reset();
                    void preview.refetch();
                    void count.refetch();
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
              <button type="button" className={buttons.button} onClick={() => applySeparator(detected)}>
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
      </div>

      {importDataset.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, importDataset.error)}
        </p>
      )}
    </Dialog>
  );
}
