import { AlertTriangle, CheckCircle2, LoaderCircle, Rows3 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useDatasetIssue } from "../../api/datasets";
import { useProcessAll, useSample, useSetSample, useSourceRows } from "../../api/samples";
import type { DatasetEntry, FullRun } from "../../api/types";
import { errorText, issueText } from "../../i18n/errors";
import { useStepTitle } from "../../operations/titles";
import buttons from "../../ui/buttons.module.css";
import { useSampleText } from "../../workspace/sampleDraft";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./SampleNotice.module.css";

const NAMES_SHOWN = 8;

/** What the steps gave on every row: its size and how it differs from the sample, or the step that fails. */
function FullResult({ full, dataset }: { full: FullRun; dataset: DatasetEntry }) {
  const { t, i18n } = useTranslation();
  const stepTitle = useStepTitle();
  const number = new Intl.NumberFormat(i18n.language);
  if (full.issue) {
    return (
      <div className={styles.result}>
        <p className={styles.failing}>
          <AlertTriangle size={14} aria-hidden="true" />
          {t("sample.fullFails", { n: full.issue.index + 1, title: stepTitle(dataset.steps[full.issue.index] ?? full.issue) })}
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
      <p className={styles.done}>
        <CheckCircle2 size={14} aria-hidden="true" />
        {t("sample.fullDone", {
          source: number.format(full.source_rows),
          rows: number.format(full.rows),
          columns: number.format(full.columns),
        })}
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
 * Over the Data, Profile and Schema views of a dataset that works on some rows of its file: which rows and how
 * many, with the actions to change them and to run the steps on every row (a sample is never shown as if it were
 * the whole dataset).
 */
export function SampleNotice({ dataset }: { dataset: DatasetEntry }) {
  const { t } = useTranslation();
  const sample = useSample(dataset);
  const source = useSourceRows(sample ? dataset.id : null);
  const issue = useDatasetIssue(dataset); // of the sample: the module says it on its own
  const processAll = useProcessAll(dataset.id);
  const loadAll = useSetSample();
  const describe = useSampleText();
  const show = useWorkspaceDialogs((state) => state.show);
  if (!sample) return null;
  const total = sample.full?.source_rows ?? source.data?.rows;
  const error = processAll.error ?? loadAll.error;
  return (
    <section className={styles.notice} aria-label={t("sample.notice")}>
      <div className={styles.row}>
        <span className={styles.title}>
          <Rows3 size={16} aria-hidden="true" />
          {t("sample.title", { sample: describe(sample, total) })}
        </span>
        {sample.seed !== undefined && (
          <span className={styles.seed}>{t("sample.seedShown", { seed: String(sample.seed) })}</span>
        )}
        <span className={styles.hint}>{t("sample.approximate")}</span>
        <button
          type="button"
          className={buttons.button}
          disabled={loadAll.isPending}
          onClick={() => show({ kind: "sample", datasetId: dataset.id })}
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
        <div className={styles.row}>
          <span className={styles.hint}>{t("sample.notEditable")}</span>
          <button
            type="button"
            className={buttons.button}
            disabled={loadAll.isPending}
            onClick={() => loadAll.mutate({ datasetId: dataset.id, rows: 0, take: "first" })}
          >
            {t(loadAll.isPending ? "sample.applying" : "sample.loadAll")}
          </button>
        </div>
      )}
      <div role="status">
        {processAll.running ? (
          <p className={styles.running}>
            <LoaderCircle size={14} aria-hidden="true" /> {t("sample.processing")}
          </p>
        ) : (
          sample.full && !(issue && sample.full.issue) && <FullResult full={sample.full} dataset={dataset} />
        )}
      </div>
      {error && !processAll.running && (
        <p role="alert" className={styles.error}>
          {errorText(t, error)}
        </p>
      )}
    </section>
  );
}
