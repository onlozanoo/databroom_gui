import { CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useActiveDataset, useDatasetPreview } from "../api/datasets";
import { useHealth } from "../api/queries";
import { useRuns } from "../api/runs";
import { useSample } from "../api/samples";
import { RunningFunctions } from "../code/RunningFunctions";
import { useViewedStep } from "../modules/data-cleaning/history";
import { RunningTasks } from "./RunningTasks";
import { useSampleText } from "../workspace/sampleDraft";
import styles from "./StatusBar.module.css";

export function StatusBar() {
  const { t, i18n } = useTranslation();
  const health = useHealth();
  const dataset = useActiveDataset();
  const preview = useDatasetPreview(dataset?.id, useViewedStep(dataset));
  const sample = useSample(dataset);
  const describe = useSampleText();
  const none = t("status.none");
  const data = preview.data?.dataset_id === dataset?.id ? preview.data : undefined;
  const number = new Intl.NumberFormat(i18n.language);
  const running = useRuns().data?.filter((run) => run.status === "running") ?? [];

  let connection;
  if (health.isPending) {
    connection = (
      <span className={styles.item}>
        <LoaderCircle size={14} aria-hidden="true" /> {t("status.connecting")}
      </span>
    );
  } else if (health.isError) {
    connection = (
      <span className={`${styles.item} ${styles.error}`}>
        <CircleX size={14} aria-hidden="true" /> {t("status.disconnected")}
      </span>
    );
  } else {
    connection = (
      <span className={styles.item}>
        <CircleCheck size={14} aria-hidden="true" /> {t("status.connected")}
      </span>
    );
  }

  return (
    <footer className={styles.statusbar} aria-label={t("status.label")}>
      <span className={styles.item}>
        {t("status.engine")}: {data ? t(`status.engine_${data.engine}`) : none}
      </span>
      <span className={styles.item}>
        {t("status.rows")}: {data ? number.format(data.total_rows) : none}
      </span>
      {sample && (
        <span className={styles.item} data-testid="sample">
          {t("sample.title", { sample: describe(sample) })}
        </span>
      )}
      <span className={styles.item}>
        {t("status.columns")}: {data ? number.format(data.total_columns) : none}
      </span>
      <span role="status" className={styles.item} data-testid="running-scripts">
        {running.length > 0 && (
          <>
            <LoaderCircle size={14} aria-hidden="true" />
            {running.length === 1
              ? t("runs.statusOne", { name: running[0].name })
              : t("runs.statusMany", { count: running.length })}
          </>
        )}
      </span>
      <RunningFunctions />
      <RunningTasks />
      <span className={styles.spacer} />
      {health.data && (
        <span className={styles.item} data-testid="core-version">
          {t("status.core", { version: health.data.core_version })}
        </span>
      )}
      <span role="status">{connection}</span>
    </footer>
  );
}
