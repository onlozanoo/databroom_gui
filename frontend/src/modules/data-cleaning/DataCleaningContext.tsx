import { useTranslation } from "react-i18next";

import { useActiveDataset } from "../../api/datasets";
import { useProject } from "../../api/projects";
import type { Step } from "../../api/types";
import panel from "../../shell/SidePanel.module.css";
import styles from "./DataCleaningModule.module.css";

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Short, readable parameters of a step (the full step is in the manifest). */
function stepDetail(step: Step): string {
  const kwargs = step.kwargs ?? {};
  if (step.function === "rename_columns" && kwargs.mapping && typeof kwargs.mapping === "object") {
    return Object.entries(kwargs.mapping as Record<string, string>)
      .map(([from, to]) => `${from} → ${to}`)
      .join(", ");
  }
  if (step.function === "select_columns" && Array.isArray(kwargs.columns)) return kwargs.columns.join(", ");
  if (step.function === "remove_empty_rows" && typeof kwargs.threshold === "number") {
    return `≥ ${Math.round(kwargs.threshold * 100)} %`;
  }
  return "";
}

/** Steps of the active dataset (contextual section of the side panel). */
export function DataCleaningContext() {
  const { t } = useTranslation();
  const project = useProject();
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
                  {t(`operations.${step.function}.title`, { defaultValue: step.function })}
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
