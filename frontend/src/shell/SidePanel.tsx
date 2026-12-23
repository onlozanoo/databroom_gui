import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Suspense, type ComponentType } from "react";
import { useTranslation } from "react-i18next";

import buttons from "../ui/buttons.module.css";

import { DatasetsSection } from "../workspace/DatasetsSection";
import { OperationsSection } from "../workspace/OperationsSection";
import { PipelinesSection } from "../workspace/PipelinesSection";
import { ScriptsSection } from "../workspace/ScriptsSection";
import { SnapshotsSection } from "../workspace/SnapshotsSection";
import styles from "./SidePanel.module.css";
import { SIDE_PANEL_ID } from "./SidePanelResizer";

interface SidePanelProps {
  Context?: ComponentType;
  collapsed?: boolean;
  /** Given in the modules where the panel can be collapsed. */
  onToggle?: () => void;
}

/** Workspace panel: owned by the shell, kept when switching modules. */
export function SidePanel({ Context, collapsed, onToggle }: SidePanelProps) {
  const { t } = useTranslation();
  const toggle = t(collapsed ? "workspace.show" : "workspace.hide");
  return (
    <aside
      id={SIDE_PANEL_ID}
      className={collapsed ? `${styles.panel} ${styles.rail}` : styles.panel}
      aria-label={t("workspace.label")}
    >
      {onToggle && (
        // the same button open and closed, so the focus stays on it
        <button type="button" className={`${buttons.icon} ${styles.toggle}`} aria-label={toggle} title={toggle} onClick={onToggle}>
          {collapsed ? <PanelLeftOpen size={16} aria-hidden="true" /> : <PanelLeftClose size={16} aria-hidden="true" />}
        </button>
      )}
      {!collapsed && (
        <>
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
        </>
      )}
    </aside>
  );
}
