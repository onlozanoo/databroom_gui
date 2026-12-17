import { Plus, Sheet, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useActiveDataset, useSelectDataset } from "../api/datasets";
import { useProject } from "../api/projects";
import panel from "../shell/SidePanel.module.css";
import { useWorkspaceDialogs } from "./store";
import styles from "./Workspace.module.css";

/** Datasets of the open project: select the active one, import, remove. */
export function DatasetsSection() {
  const { t } = useTranslation();
  const project = useProject();
  const active = useActiveDataset();
  const select = useSelectDataset();
  const show = useWorkspaceDialogs((state) => state.show);
  const datasets = project.data?.manifest.datasets ?? [];

  return (
    <section className={panel.section} aria-labelledby="ws-datasets">
      <div className={styles.headingRow}>
        <h2 id="ws-datasets" className={panel.heading}>
          {t("workspace.datasets")}
        </h2>
        <button
          type="button"
          className={styles.smallIcon}
          aria-label={t("datasets.import")}
          title={t("datasets.import")}
          onClick={() => show({ kind: "import" })}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
      {datasets.length === 0 ? (
        <p className={panel.empty}>{t("workspace.empty")}</p>
      ) : (
        <ul className={styles.list} aria-label={t("workspace.datasets")}>
          {datasets.map((dataset) => {
            const isActive = dataset.id === active?.id;
            return (
              <li key={dataset.id} className={isActive ? `${styles.item} ${styles.active}` : styles.item}>
                <button
                  type="button"
                  className={styles.itemButton}
                  aria-current={isActive ? "true" : undefined}
                  onClick={() => !isActive && select.mutate(dataset.id)}
                >
                  <Sheet size={14} aria-hidden="true" />
                  <span className={styles.itemName}>{dataset.name}</span>
                </button>
                <button
                  type="button"
                  className={styles.smallIcon}
                  aria-label={t("datasets.removeNamed", { name: dataset.name })}
                  title={t("datasets.remove")}
                  onClick={() => show({ kind: "remove", datasetId: dataset.id, name: dataset.name })}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
