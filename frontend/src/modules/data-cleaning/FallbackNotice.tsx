import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useSaveParquetCopy } from "../../api/datasets";
import { useProject } from "../../api/projects";
import type { DatasetEntry } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import styles from "./SampleNotice.module.css";

/**
 * Over the views of a dataset whose source polars could not read directly: Core read it with pandas and passed it to
 * polars through a temporary Parquet file, which is slower. It can keep that Parquet in the project, which is then
 * read directly with the same data (undoable).
 */
export function FallbackNotice({ dataset }: { dataset: DatasetEntry }) {
  const { t } = useTranslation();
  const project = useProject();
  const save = useSaveParquetCopy();
  const fallback = project.data?.fallbacks?.[dataset.id];
  if (!fallback) return null;
  return (
    <section className={styles.notice} aria-label={t("fallback.notice")}>
      <div className={styles.row}>
        <span className={styles.title}>
          <Info size={16} aria-hidden="true" />
          {t("fallback.title")}
        </span>
        <span className={styles.hint}>{t("fallback.text")}</span>
        <button type="button" className={buttons.button} disabled={save.isPending}
          onClick={() => void save.run(dataset.id).catch(() => undefined)}
        >
          {t(save.isPending ? "fallback.saving" : "fallback.save")}
        </button>
      </div>
      {fallback.reason && (
        <div className={styles.result}>
          <p className={styles.mono}>{t("fallback.reason", { reason: fallback.reason })}</p>
        </div>
      )}
      {save.isError && (
        <p role="alert" className={styles.error}>
          {errorText(t, save.error)}
        </p>
      )}
    </section>
  );
}
