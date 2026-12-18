import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";

import { DatasetsSection } from "../workspace/DatasetsSection";
import { PipelinesSection } from "../workspace/PipelinesSection";
import { SnapshotsSection } from "../workspace/SnapshotsSection";
import styles from "./SidePanel.module.css";

// Scripts get their content in a later version
const RESOURCES = ["scripts"] as const;

/** Fixed workspace panel: owned by the shell, kept when switching modules. */
export function SidePanel({ Context }: { Context?: ComponentType }) {
  const { t } = useTranslation();
  return (
    <aside className={styles.panel} aria-label={t("workspace.label")}>
      <DatasetsSection />
      <PipelinesSection />
      {RESOURCES.map((resource) => (
        <section key={resource} className={styles.section} aria-labelledby={`ws-${resource}`}>
          <h2 id={`ws-${resource}`} className={styles.heading}>
            {t(`workspace.${resource}`)}
          </h2>
          <p className={styles.empty}>{t("workspace.empty")}</p>
        </section>
      ))}
      <SnapshotsSection />
      {Context && (
        <div className={styles.context} data-testid="module-context">
          <Context />
        </div>
      )}
    </aside>
  );
}
