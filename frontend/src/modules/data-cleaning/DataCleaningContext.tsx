import { useTranslation } from "react-i18next";

import { useActiveDataset } from "../../api/datasets";
import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import type { Step } from "../../api/types";
import panel from "../../shell/SidePanel.module.css";
import styles from "./DataCleaningModule.module.css";
import { useHistoryView, useViewedStep } from "./history";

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

/**
 * Steps of the active dataset (contextual section of the side panel), numbered from 0 (the source).
 * Clicking one shows the state after it, read-only; clicking the last one goes back to the end.
 */
export function DataCleaningContext() {
  const { t, i18n } = useTranslation();
  const project = useProject();
  const operations = useOperations(i18n.language);
  const titles = new Map((operations.data ?? []).map((operation) => [operation.name, operation.title]));
  const dataset = useActiveDataset();
  const viewed = useViewedStep(dataset);
  const show = useHistoryView((state) => state.show);
  const source = dataset?.source ? project.data?.manifest.sources[dataset.source] : undefined;

  if (!dataset) {
    return (
      <section className={panel.section} aria-labelledby="dc-steps">
        <h2 id="dc-steps" className={panel.heading}>
          {t("modules.dataCleaning.steps")}
        </h2>
        <p className={panel.empty}>{t("modules.dataCleaning.noSteps")}</p>
      </section>
    );
  }

  const shown = viewed ?? dataset.steps.length;
  const itemClass = (index: number, enabled = true) =>
    [styles.step, !enabled && styles.disabled, index > shown && styles.later].filter(Boolean).join(" ");

  return (
    <section className={panel.section} aria-labelledby="dc-steps">
      <h2 id="dc-steps" className={panel.heading}>
        {t("modules.dataCleaning.steps")}
      </h2>
      <ol className={styles.steps} aria-labelledby="dc-steps" start={0}>
        <li className={itemClass(0)}>
          <button
            type="button"
            className={styles.stepButton}
            aria-current={shown === 0 ? "step" : undefined}
            title={t("modules.dataCleaning.viewStep")}
            onClick={() => show(dataset, 0)}
          >
            <span className={styles.stepName}>{t("modules.dataCleaning.origin")}</span>
            {source && (
              <span className={styles.stepDetail} title={source.path}>
                {fileName(source.path)}
                {source.storage === "copied" ? ` · ${t("modules.dataCleaning.copied")}` : ""}
              </span>
            )}
          </button>
        </li>
        {dataset.steps.map((step, index) => {
          const detail = stepDetail(step);
          const position = index + 1;
          return (
            <li key={step.id} className={itemClass(position, step.enabled)}>
              <button
                type="button"
                className={styles.stepButton}
                aria-current={shown === position ? "step" : undefined}
                title={t("modules.dataCleaning.viewStep")}
                onClick={() => show(dataset, position)}
              >
                <span className={styles.stepName}>{titles.get(step.function) ?? step.function}</span>
                {detail && (
                  <span className={styles.stepDetail} title={detail}>
                    {detail}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
