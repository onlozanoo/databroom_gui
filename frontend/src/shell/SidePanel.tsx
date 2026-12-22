import { Suspense, type ComponentType } from "react";
import { useTranslation } from "react-i18next";

import { DatasetsSection } from "../workspace/DatasetsSection";
import { OperationsSection } from "../workspace/OperationsSection";
import { PipelinesSection } from "../workspace/PipelinesSection";
import { ScriptsSection } from "../workspace/ScriptsSection";
import { SnapshotsSection } from "../workspace/SnapshotsSection";
import styles from "./SidePanel.module.css";
import { SIDE_PANEL_ID } from "./SidePanelResizer";

/** Fixed workspace panel: owned by the shell, kept when switching modules. */
export function SidePanel({ Context }: { Context?: ComponentType }) {
  const { t } = useTranslation();
  return (
    <aside id={SIDE_PANEL_ID} className={styles.panel} aria-label={t("workspace.label")}>
      <DatasetsSection />
      <PipelinesSection />
      <OperationsSection />
      <ScriptsSection />
      <SnapshotsSection />
      {Context && (
        <div className={styles.context} data-testid="module-context">
          <Suspense fallback={null}>
            <Context />
          </Suspense>
        </div>
      )}
    </aside>
  );
}
