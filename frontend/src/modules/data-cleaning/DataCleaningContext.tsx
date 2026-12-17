import { useTranslation } from "react-i18next";

import { useActiveDataset } from "../../api/datasets";
import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import type { Step } from "../../api/types";
import panel from "../../shell/SidePanel.module.css";
import styles from "./DataCleaningModule.module.css";

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(formatValue).join(", ");
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => `${key} → ${formatValue(item)}`)
      .join(", ");
  }
  return String(value);
}

/** Short, readable parameters of a step (the full step is in the manifest). */
export function stepDetail(step: Step): string {
  const entries = Object.entries(step.kwargs ?? {});
  if (entries.length === 1) return formatValue(entries[0][1]);
  return entries.map(([key, value]) => `${key}: ${formatValue(value)}`).join(" · ");
}

/** Steps of the active dataset (contextual section of the side panel). */
export function DataCleaningContext() {
  const { t, i18n } = useTranslation();
  const project = useProject();
  const operations = useOperations(i18n.language);
  const titles = new Map((operations.data ?? []).map((operation) => [operation.name, operation.title]));
  const dataset = useActiveDataset();
  const source = dataset?.source ? project.data?.manifest.sources[dataset.source] : undefined;

  return (
    <section className={panel.section} aria-labelledby="dc-steps">
      <h2 id="dc-steps" className={panel.heading}>
        {t("modules.dataCleaning.steps")}
      </h2>
      {!dataset ? (
        <p className={panel.empty}>{t("modules.dataCleaning.noSteps")}</p>
      ) : (
        <ol className={styles.steps} aria-labelledby="dc-steps">
          <li className={styles.step}>
            <span className={styles.stepName}>{t("modules.dataCleaning.origin")}</span>
            {source && (
              <span className={styles.stepDetail} title={source.path}>
                {fileName(source.path)}
                {source.storage === "copied" ? ` · ${t("modules.dataCleaning.copied")}` : ""}
              </span>
            )}
          </li>
          {dataset.steps.map((step) => {
            const detail = stepDetail(step);
            return (
              <li key={step.id} className={step.enabled ? styles.step : `${styles.step} ${styles.disabled}`}>
                <span className={styles.stepName}>
                  {titles.get(step.function) ?? step.function}
                </span>
                {detail && (
                  <span className={styles.stepDetail} title={detail}>
                    {detail}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
