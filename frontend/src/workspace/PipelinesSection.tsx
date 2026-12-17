import { FileCog, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useActiveDataset } from "../api/datasets";
import { useProject } from "../api/projects";
import { useViewedStep } from "../modules/data-cleaning/history";
import panel from "../shell/SidePanel.module.css";
import { useWorkspaceDialogs } from "./store";
import styles from "./Workspace.module.css";

/** Pipelines saved in the project: save the active dataset's steps, apply one to the active dataset. */
export function PipelinesSection() {
  const { t } = useTranslation();
  const project = useProject();
  const dataset = useActiveDataset();
  const viewing = useViewedStep(dataset) !== null;
  const show = useWorkspaceDialogs((state) => state.show);
  const pipelines = project.data?.manifest.pipelines ?? [];
  const canSave = Boolean(dataset && dataset.steps.some((step) => step.enabled) && !viewing);
  const canApply = Boolean(dataset && !viewing);

  return (
    <section className={panel.section} aria-labelledby="ws-pipelines">
      <div className={styles.headingRow}>
        <h2 id="ws-pipelines" className={panel.heading}>
          {t("workspace.pipelines")}
        </h2>
        <button
          type="button"
          className={styles.smallIcon}
          aria-label={t("pipelines.saveSteps")}
          title={t("pipelines.saveSteps")}
          disabled={!canSave}
          onClick={() => dataset && show({ kind: "savePipeline", datasetId: dataset.id })}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
      {pipelines.length === 0 ? (
        <p className={panel.empty}>{t("workspace.empty")}</p>
      ) : (
        <ul className={styles.list} aria-label={t("workspace.pipelines")}>
          {pipelines.map((pipeline) => {
            const name = pipeline.name ?? pipeline.path;
            return (
              <li key={pipeline.id} className={styles.item}>
                <button
                  type="button"
                  className={styles.itemButton}
                  disabled={!canApply}
                  title={t("pipelines.applyToActive")}
                  aria-label={t("pipelines.applyNamed", { name })}
                  onClick={() => dataset && show({ kind: "applyPipeline", datasetId: dataset.id, pipeline })}
                >
                  <FileCog size={14} aria-hidden="true" />
                  <span className={styles.itemName}>{name}</span>
                  {pipeline.steps !== undefined && (
                    <span className={styles.itemMeta}>{t("pipelines.steps", { count: pipeline.steps })}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
