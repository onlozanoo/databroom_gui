import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useSaveParquetCopy } from "../../api/datasets";
import { useProject } from "../../api/projects";
import type { DatasetEntry } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { EdgeNotice } from "./EdgeNotice";
import styles from "./EdgeNotice.module.css";

/**
 * At the right edge of a dataset whose source polars could not read directly: Core read it with pandas and passed it to
 * polars through a temporary Parquet file, which is slower. It can keep that Parquet in the project, which is then
 * read directly with the same data (undoable).
 */
export function FallbackNotice({ dataset }: { dataset: DatasetEntry }) {
  const { t } = useTranslation();
  const project = useProject();
  const save = useSaveParquetCopy();
  const fallback = project.data?.fallbacks?.[dataset.id];
  if (!fallback) return null;
  const error = save.isError ? errorText(t, save.error) : null;
  return (
    <EdgeNotice
      name={t("fallback.notice")}
      summary={t("fallback.title")}
      icon={Info}
      state={save.isPending ? "running" : error ? "failed" : undefined}
      status={save.isPending ? t("fallback.saving") : (error ?? undefined)}
    >
      {() => (
        <>
          <p className={styles.title}>{t("fallback.title")}</p>
          <p className={styles.text}>{t("fallback.text")}</p>
          {fallback.reason && <p className={`${styles.text} ${styles.mono}`}>{t("fallback.reason", { reason: fallback.reason })}</p>}
          <div className={styles.actions}>
            <button type="button" className={buttons.button} disabled={save.isPending}
              onClick={() => void save.run(dataset.id).catch(() => undefined)}
            >
              {t(save.isPending ? "fallback.saving" : "fallback.save")}
            </button>
          </div>
          {error && <p className={styles.error}>{error}</p>}
        </>
      )}
    </EdgeNotice>
  );
}
