import { AlertTriangle, BookMarked, CircleCheck, CircleX, FlaskConical, LoaderCircle, Save } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import {
  outdatedSteps, READ_DELAY_MS, useCopyOperation, useReadFunction, useSaveFunction, useTryFunction,
} from "../../api/custom";
import { useDatasetPreview } from "../../api/datasets";
import { useProject } from "../../api/projects";
import type { DatasetEntry, FunctionTry, OwnFunction, OwnOperations, OwnScope } from "../../api/types";
import { RunningFunctions } from "../../code/RunningFunctions";
import { useCodeWorkspace, type OpenFunction } from "../../code/store";
import { errorText } from "../../i18n/errors";
import { buildKwargs, keptValues } from "../../operations/form";
import { ParamField } from "../../operations/ParamField";
import buttons from "../../ui/buttons.module.css";
import { CodeEditor } from "../../ui/CodeEditor";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./CodeModule.module.css";

/** How the last try went: the error and its line, or the table it gave, with what the function printed. */
function TryResult({ result, dataset, stale }: { result: FunctionTry; dataset: string; stale: boolean }) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const { result: table, error } = result;
  const sampled = result.sample_rows < result.total_rows;
  return (
    <div className={styles.tryResult} data-testid="try-result">
      {error ? (
        <p role="alert" className={styles.tryError}>
          <CircleX size={14} aria-hidden="true" />
          <span>
            {error.code === "function_timed_out" || error.code === "function_cancelled"
              ? t(`own.try_${error.code}`, { seconds: error.seconds })
              : error.line
                ? t("own.tryFailedLine", { line: error.line, message: error.message })
                : t("own.tryFailed", { message: error.message })}
          </span>
        </p>
      ) : (
        <p role="status" className={styles.tryOk}>
          <CircleCheck size={14} aria-hidden="true" />
          {t("own.tryWorked", {
            rows: number.format(table!.total_rows),
            columns: number.format(table!.total_columns),
            elapsed: number.format(result.elapsed),
          })}
        </p>
      )}
      <p className={styles.muted}>
        {t(sampled ? "own.triedOn" : "own.triedOnAll", {
          sample: number.format(result.sample_rows), total: number.format(result.total_rows), dataset,
        })}
        {stale && ` ${t("own.tryStale")}`}
      </p>
      {result.stable === false && (
        <p className={styles.tryWarning}>
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{t("own.unstable")}</span>
        </p>
      )}
      {error?.traceback && (
        <details className={styles.traceback}>
          <summary>{t("own.traceback")}</summary>
          <pre>{error.traceback}</pre>
        </details>
      )}
      {result.output && (
        <>
          <h3 className={styles.columnTitle}>{t("own.output")}</h3>
          <pre className={styles.tryOutput}>{result.output}</pre>
        </>
      )}
      {table && (
        <div className={styles.previewTable} tabIndex={0} role="region" aria-label={t("own.tryTable")}>
          <table>
            <thead>
              <tr>
                {table.columns.map((column) => (
                  <th key={column.name} scope="col">
                    <span className={styles.columnName}>{column.name}</span>
                    <span className={styles.dtype}>{column.dtype}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, index) => (
                <tr key={index}>
                  {row.map((value, column) => (
                    <td key={column} className={value === null ? styles.null : undefined}>
                      {value === null ? "" : String(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * A function of the user in its tab: the editor on the left; on the right the fields its form will have (read from the
 * text, which does not run) and Try, which runs it on the first rows of the active dataset without changing anything.
 */
export function FunctionView({ fn, dataset }: { fn: OpenFunction; dataset: DatasetEntry | null }) {
  const { t } = useTranslation();
  const project = useProject();
  const editFunction = useCodeWorkspace((state) => state.editFunction);
  const setFunctionValues = useCodeWorkspace((state) => state.setFunctionValues);
  const functionSaved = useCodeWorkspace((state) => state.functionSaved);
  const show = useWorkspaceDialogs((state) => state.show);
  const preview = useDatasetPreview(dataset?.id);
  const reading = useReadFunction(fn.code, READ_DELAY_MS);
  const save = useSaveFunction();
  const copy = useCopyOperation();
  const tried = useTryFunction();
  const fields = useRef<HTMLFormElement>(null);
  const [attempted, setAttempted] = useState(false);
  const [written, setWritten] = useState<{ path: string; renamedFrom: string | null } | null>(null);
  /** Where a file with other code has that name: saving there asks first. */
  const [conflict, setConflict] = useState<OwnScope | null>(null);

  // while the text is being written it is often not valid: the form of the last one that was stays
  const lastDefinition = useRef<OwnFunction | null>(null);
  if (reading.data?.operation) lastDefinition.current = reading.data.operation;
  const definition = lastDefinition.current;
  const problem = reading.settling ? null : reading.data?.error ?? null;
  const columns = useMemo(() => preview.data?.columns.map((column) => column.name) ?? [], [preview.data]);
  const values = useMemo(
    () => (definition ? keptValues(definition, fn.values, columns) : {}), [definition, fn.values, columns],
  );
  const { kwargs, errors } = useMemo(
    () => (definition ? buildKwargs(definition, values, true) : { kwargs: null, errors: {} }), [definition, values],
  );
  const dirty = fn.code !== fn.saved;
  const ready = Boolean(definition) && !problem && !reading.settling;
  const result = tried.data;
  const stale = Boolean(result) && tried.variables?.source !== fn.code;
  const errorLine = !stale && result?.error?.line ? result.error.line : null;
  const mark = useMemo(() => (errorLine ? { first: errorLine, last: errorLine } : null), [errorLine]);
  const engine = preview.data?.engine;

  const forget = () => {
    setWritten(null);
    setConflict(null);
    save.reset();
    copy.reset();
  };

  const submitTry = () => {
    if (!dataset || !ready || tried.isPending) return;
    if (!kwargs) {
      setAttempted(true);
      fields.current?.querySelector<HTMLElement>(":is(input, select, textarea)")?.focus();
      return;
    }
    tried.mutate({ source: fn.code, params: kwargs, dataset_id: dataset.id, base_sha256: fn.base });
  };

  /** The steps of the project that still use the version before this one: the user decides which ones change. */
  const offerUpdate = (name: string, lists: OwnOperations) => {
    if (outdatedSteps(project.data, lists, name).length) show({ kind: "updateSteps", name });
  };

  const submitSave = async (scope: OwnScope, overwrite = false) => {
    forget();
    try {
      const saved = await save.mutateAsync({ source: fn.code, scope, base_sha256: fn.base, overwrite });
      const item = saved[scope].find((entry) => entry.name === saved.name);
      functionSaved(fn.id, {
        scope, name: saved.name, code: fn.code, base: item?.sha256 ?? null,
        project: scope === "project" ? project.data?.manifest.id ?? null : null,
      });
      setWritten({ path: saved.written, renamedFrom: fn.name && fn.name !== saved.name ? fn.name : null });
      if (scope === "project") offerUpdate(saved.name, saved);
    } catch (error) {
      if (error instanceof ApiError && error.code === "file_exists") setConflict(scope);
    }
  };

  /** Copy the saved operation to the other place. */
  const submitCopy = async (to: OwnScope, overwrite = false) => {
    if (!fn.name) return;
    forget();
    try {
      const saved = await copy.mutateAsync({ name: fn.name, type: "function", to, overwrite });
      setWritten({ path: saved.written, renamedFrom: null });
      if (to === "project") offerUpdate(saved.name, saved);
    } catch (error) {
      if (error instanceof ApiError && error.code === "file_exists") setConflict(to);
    }
  };

  const other: OwnScope = fn.scope === "library" ? "project" : "library";
  const saving = save.isPending || copy.isPending;
  const error = conflict ? null : save.error ?? copy.error;

  return (
    <div className={styles.functionColumns}>
      <div className={styles.code}>
        <div className={styles.bar}>
          <span className={styles.barLabel}>{t(fn.scope ? `own.in_${fn.scope}` : "own.notSaved")}</span>
          {dirty && <span className={styles.muted}>· {t("code.unsaved")}</span>}
          <span className={styles.saveButtons}>
            <button
              type="button"
              className={buttons.button}
              disabled={saving || !ready || (fn.scope !== null && dirty)}
              title={fn.scope !== null && dirty ? t("own.saveFirst") : undefined}
              onClick={() => void (fn.scope === null ? submitSave("library") : submitCopy(other))}
            >
              <BookMarked size={14} aria-hidden="true" />
              {t(other === "library" ? "own.saveToLibrary" : "own.copyToProject")}
            </button>
            <button
              type="button"
              className={buttons.primary}
              disabled={saving || !ready || (fn.scope !== null && !dirty)}
              onClick={() => void submitSave(fn.scope ?? "project")}
            >
              <Save size={14} aria-hidden="true" />
              {t(fn.scope ? "own.save" : "own.saveToProject")}
            </button>
          </span>
        </div>
        {conflict && (
          <div role="alert" className={styles.conflict}>
            <span>{t(`own.exists_${conflict}`, { name: definition?.name })}</span>
            <button
              type="button"
              className={buttons.danger}
              disabled={saving}
              onClick={() => void (fn.scope === null || fn.scope === conflict
                ? submitSave(conflict, true) : submitCopy(conflict, true))}
            >
              {t("code.replace")}
            </button>
            <button type="button" className={buttons.button} onClick={forget}>
              {t("common.cancel")}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className={styles.alert}>
            {errorText(t, error)}
          </p>
        )}
        {written && (
          <p role="status" className={styles.muted}>
            {t("own.savedIn", { path: written.path })}
            {written.renamedFrom && ` ${t("own.renamed", { name: written.renamedFrom })}`}
          </p>
        )}
        <div className={styles.editor}>
          <CodeEditor
            value={fn.code}
            language="pandas"
            label={t("own.codeOf", { name: fn.name ?? t("own.newTab") })}
            mark={mark}
            wrap
            onChange={(code) => {
              editFunction(fn.id, code);
              if (written || conflict || error) forget();
            }}
          />
        </div>
      </div>
      <section className={styles.tryPanel} aria-labelledby="own-form-title">
        {problem && (
          <p role="alert" className={styles.tryError} data-testid="function-problem">
            <CircleX size={14} aria-hidden="true" />
            <span>
              {problem.line
                ? t("own.problemLine", { line: problem.line, message: problem.message })
                : t("own.problem", { message: problem.message })}
            </span>
          </p>
        )}
        {reading.isError && (
          <p role="alert" className={styles.alert}>
            {errorText(t, reading.error)}
          </p>
        )}
        <h2 id="own-form-title" className={styles.columnTitle}>
          {t("own.form")}
        </h2>
        {definition && (
          <>
            <div>
              <p className={styles.functionTitle}>{definition.title}</p>
              {definition.description && <p className={styles.muted}>{definition.description}</p>}
            </div>
            <form
              ref={fields}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                submitTry();
              }}
            >
              {definition.params.length === 0 && <p className={styles.muted}>{t("own.noFields")}</p>}
              {definition.params.map((param) => {
                const fieldError = errors[param.name];
                return (
                  <ParamField
                    key={`${param.name}:${param.kind}`}
                    param={param}
                    value={values[param.name]}
                    onChange={(value) => setFunctionValues(fn.id, { ...fn.values, [param.name]: value })}
                    columns={columns}
                    error={fieldError && (attempted || fieldError.code !== "required") ? fieldError : undefined}
                  />
                );
              })}
              <div className={styles.bar}>
                <button type="submit" className={buttons.button} disabled={!dataset || !ready || tried.isPending}>
                  {tried.isPending ? (
                    <LoaderCircle size={14} aria-hidden="true" />
                  ) : (
                    <FlaskConical size={14} aria-hidden="true" />
                  )}
                  {t(tried.isPending ? "own.trying" : "own.try")}
                </button>
                {tried.isPending && <RunningFunctions />}
              </div>
              <p className={styles.muted}>
                {dataset ? t("own.tryHint", { dataset: dataset.name }) : t("own.tryNeedsData")}
              </p>
              {engine && definition.engine !== engine && (
                <p className={styles.muted}>{t("own.converts", { engine: definition.engine, data: engine })}</p>
              )}
            </form>
          </>
        )}
        {tried.isError && (
          <p role="alert" className={styles.alert}>
            {errorText(t, tried.error)}
          </p>
        )}
        {result && !tried.isPending && (
          <TryResult
            result={result}
            dataset={project.data?.manifest.datasets.find((item) => item.id === result.dataset_id)?.name ?? ""}
            stale={stale}
          />
        )}
      </section>
    </div>
  );
}
