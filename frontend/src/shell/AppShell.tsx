import { Suspense, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router";

import { useProject, useSelectModule } from "../api/projects";
import type { ProjectState } from "../api/types";
import { findModule } from "../modules/registry";
import { useProjectActions } from "../projects/actions";
import { GuideDock } from "../wiki/Guide";
import { WorkspaceDialogs } from "../workspace/WorkspaceDialogs";
import styles from "./AppShell.module.css";
import { useSidePanel } from "./panelWidth";
import { SidePanel } from "./SidePanel";
import { SidePanelResizer } from "./SidePanelResizer";
import { StatusBar } from "./StatusBar";
import { TopBar } from "./TopBar";

/** Modules need an open project or quick session; without one the user goes to Home. */
export function AppShell() {
  const { t } = useTranslation();
  const project = useProject();
  if (project.isPending) return <p className={styles.loading}>{t("common.loading")}</p>;
  if (!project.data) return <Navigate to="/" replace />;
  return <Shell project={project.data} />;
}

/** Fixed layout (DESIGN_GUIDE section 5): top bar, workspace panel, guide of the module when it is open, active module,
 *  status bar. */
function Shell({ project }: { project: ProjectState }) {
  const { t } = useTranslation();
  const { moduleId } = useParams();
  const module = findModule(moduleId);
  const { save } = useProjectActions();
  const selectModule = useSelectModule();
  const remember = useRef(selectModule.mutate);
  remember.current = selectModule.mutate;
  const lastModule = project.manifest.ui?.active_module;
  // a module may want the width: its workspace panel starts collapsed
  const collapsible = Boolean(module?.panelStartsCollapsed);
  const choice = useSidePanel((state) => (module ? state.collapsed[module.id] : undefined));
  const setCollapsed = useSidePanel((state) => state.setCollapsed);
  const collapsed = collapsible && (choice ?? true);

  // the module in use is remembered with the project, so the module picker preselects it next time
  useEffect(() => {
    if (module && module.id !== lastModule) remember.current({ moduleId: module.id });
  }, [module, lastModule]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [save]);

  return (
    <div className={styles.shell} data-collapsed={collapsed || undefined}>
      <TopBar project={project} module={module} />
      <SidePanel
        Context={module?.Context}
        collapsed={collapsed}
        onToggle={collapsible && module ? () => setCollapsed(module.id, !collapsed) : undefined}
      />
      {!collapsed && <SidePanelResizer />}
      {module && <GuideDock key={module.id} module={module} />}
      <main className={styles.main}>
        {module ? (
          // a module may load its code when it is first opened (docs/modules.md)
          <Suspense fallback={<p role="status" className={styles.loading}>{t("common.loading")}</p>}>
            <module.Main />
          </Suspense>
        ) : (
          <p role="alert" className={styles.notFound}>
            {t("modules.notFound", { id: moduleId })}
          </p>
        )}
      </main>
      <StatusBar />
      <WorkspaceDialogs />
    </div>
  );
}
