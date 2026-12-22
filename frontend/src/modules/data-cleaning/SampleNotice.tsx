import { AlertTriangle, CheckCircle2, Database, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useDatasetIssue } from "../../api/datasets";
import { useProcessAll, useSample, useSetSample, useSourceRows } from "../../api/samples";
import type { DatasetEntry, FullRun } from "../../api/types";
import { errorText, issueText } from "../../i18n/errors";
import { useStepTitle } from "../../operations/titles";
import buttons from "../../ui/buttons.module.css";
import { useSampleText } from "../../workspace/sampleDraft";
import { useWorkspaceDialogs } from "../../workspace/store";
import { EdgeNotice, type NoticeState } from "./EdgeNotice";
import styles from "./EdgeNotice.module.css";

const NAMES_SHOWN = 8;

/** What the steps gave on every row, in a line: the size of the result, or the step that fails. */
function useFullText(dataset: DatasetEntry): (full: FullRun) => string {
  const { t, i18n } = useTranslation();
  const stepTitle = useStepTitle();
  const number = new Intl.NumberFormat(i18n.language);
  return ({ issue, source_rows, rows, columns }) =>
    issue
      ? t("sample.fullFails", { n: issue.index + 1, title: stepTitle(dataset.steps[issue.index] ?? issue) })
      : t("sample.fullDone", { source: number.format(source_rows), rows: number.format(rows), columns: number.format(columns) });
}

/** What the steps gave on every row and how it differs from the sample, or why a step fails. */
function FullResult({ full, text }: { full: FullRun; text: string }) {
  const { t } = useTranslation();
  if (full.issue) {
    return (
      <div className={styles.result}>
        <p className={styles.failingText}>
          <AlertTriangle size={14} aria-hidden="true" />
          {text}
        </p>
        <p className={styles.mono}>{issueText(t, full.issue)}</p>
        <p>{t("sample.fullFailsHint")}</p>
      </div>
    );
  }
  const names = (list: string[]) =>
    list.length > NAMES_SHOWN
      ? t("sample.more", { names: list.slice(0, NAMES_SHOWN).join(", "), count: list.length - NAMES_SHOWN })
      : list.join(", ");
  const { only_full = [], only_sample = [], types = [] } = full.differences ?? {};
  return (
    <div className={styles.result}>
      <p className={styles.doneText}>
        <CheckCircle2 size={14} aria-hidden="true" />
        {text}
      </p>
      {only_full.length > 0 && <p>{t("sample.onlyFull", { names: names(only_full) })}</p>}
      {only_sample.length > 0 && <p>{t("sample.onlySample", { names: names(only_sample) })}</p>}
      {types.length > 0 && (
        <p>{t("sample.types", { names: names(types.map((item) => `${item.name} (${item.sample} → ${item.full})`)) })}</p>
      )}
    </div>
  );
}

/**
 * At the right edge of the Data, Profile and Schema views of a dataset that works on some rows of its file: which rows
 * and how many, with the actions to change them and to run the steps on every row. The status bar always says the
 * sample too (a sample is never shown as if it were the whole dataset).
 */
export function SampleNotice({ dataset }: { dataset: DatasetEntry }) {
  const { t } = useTranslation();
  const sample = useSample(dataset);
  const source = useSourceRows(sample ? dataset.id : null);
  const issue = useDatasetIssue(dataset); // of the sample: the module says it on its own
  const processAll = useProcessAll(dataset.id);
  const loadAll = useSetSample();
  const describe = useSampleText();
  const fullText = useFullText(dataset);
  const show = useWorkspaceDialogs((state) => state.show);
  if (!sample) return null;

  const title = t("sample.title", { sample: describe(sample, sample.full?.source_rows ?? source.data?.rows) });
  const failure = processAll.running ? null : (processAll.error ?? loadAll.error);
  const error = failure && errorText(t, failure);
  const full = !processAll.running && sample.full && !(issue && sample.full.issue) ? sample.full : null;
  let state: NoticeState | undefined;
  if (processAll.running) state = "running";
  else if (error || full?.issue) state = "failed";
  else if (full) state = "done";

  return (
    <EdgeNotice
      name={t("sample.notice")}
      summary={title}
      icon={Database}
      state={state}
      status={processAll.running ? t("sample.processing") : (error ?? (full ? fullText(full) : undefined))}
    >
      {(close) => (
        <>
          <p className={styles.title}>{title}</p>
          <p className={styles.text}>
            {sample.seed !== undefined && (
              <span className={styles.seed}>{t("sample.seedShown", { seed: String(sample.seed) })}</span>
            )}
            <span>{t("sample.approximate")}</span>
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className={buttons.button}
              disabled={loadAll.isPending}
              onClick={() => {
                close(); // the dialog gives the focus back to the tab
                show({ kind: "sample", datasetId: dataset.id });
              }}
            >
              {t("sample.change")}
            </button>
            <button
              type="button"
              className={buttons.button}
              disabled={processAll.running || sample.full !== null}
              onClick={() => processAll.mutate()}
            >
              {t("sample.processAll")}
            </button>
          </div>
          {!sample.editable && (
            <>
              <p className={styles.text}>{t("sample.notEditable")}</p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={buttons.button}
                  disabled={loadAll.isPending}
                  onClick={() => loadAll.mutate({ datasetId: dataset.id, rows: 0, take: "first" })}
                >
                  {t(loadAll.isPending ? "sample.applying" : "sample.loadAll")}
                </button>
              </div>
            </>
          )}
          {processAll.running && (
            <p className={styles.runningText}>
              <LoaderCircle size={14} aria-hidden="true" /> {t("sample.processing")}
            </p>
          )}
          {full && <FullResult full={full} text={fullText(full)} />}
          {error && <p className={styles.error}>{error}</p>}
        </>
      )}
    </EdgeNotice>
  );
}
