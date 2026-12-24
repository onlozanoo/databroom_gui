import { Link2, Plus, RefreshCw, Sheet, Trash2, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useActiveDataset, useSelectDataset } from "../api/datasets";
import { useProject } from "../api/projects";
import panel from "../shell/SidePanel.module.css";
import forms from "../ui/forms.module.css";
import { useLinkAbout, useRefreshLink } from "./links";
import { useWorkspaceDialogs } from "./store";
import styles from "./Workspace.module.css";

/** Datasets of the open project: select the active one, import, remove, and update those made by a workflow. */
export function DatasetsSection() {
  const { t } = useTranslation();
  const project = useProject();
  const active = useActiveDataset();
  const select = useSelectDataset();
  const show = useWorkspaceDialogs((state) => state.show);
  const datasets = project.data?.manifest.datasets ?? [];
  const linkOf = useLinkAbout();
  const refresh = useRefreshLink();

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
            const link = linkOf(dataset);
            const said = link && t("links.summary", { state: t(`links.short_${link.state}`) });
            return (
              <li key={dataset.id} className={isActive ? `${styles.item} ${styles.active}` : styles.item}>
                <button
                  type="button"
                  className={styles.itemButton}
                  aria-current={isActive ? "true" : undefined}
                  title={link ? `${link.origin}\n${link.text}` : undefined}
                  onClick={() => !isActive && select.mutate(dataset.id)}
                >
                  {link ? <Link2 size={14} aria-hidden="true" /> : <Sheet size={14} aria-hidden="true" />}
                  <span className={styles.itemName}>{dataset.name}</span>
                  {said && <>{" "}<span className="visually-hidden">({said})</span></>}
                  {link?.warns && <span className={styles.itemFlag}><TriangleAlert size={14} aria-hidden="true" /></span>}
                </button>
                {link?.canRefresh && link.link.outdated && (
                  <button
                    type="button"
                    className={styles.smallIcon}
                    aria-label={t("links.updateNamed", { name: dataset.name })}
                    title={t("links.update")}
                    disabled={refresh.pending !== null}
                    onClick={() => refresh.run(dataset.id)}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                  </button>
                )}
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
      {refresh.error && <p role="alert" className={forms.error}>{refresh.error}</p>}
    </section>
  );
}
