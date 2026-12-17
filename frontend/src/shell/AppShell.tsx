import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router";

import { useProject } from "../api/projects";
import type { ProjectState } from "../api/types";
import { findModule } from "../modules/registry";
import { useProjectActions } from "../projects/actions";
import { WorkspaceDialogs } from "../workspace/WorkspaceDialogs";
import styles from "./AppShell.module.css";
import { SidePanel } from "./SidePanel";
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

/** Fixed layout (DESIGN_GUIDE section 5): top bar, workspace panel, active module, status bar. */
function Shell({ project }: { project: ProjectState }) {
  const { t } = useTranslation();
  const { moduleId } = useParams();
  const module = findModule(moduleId);
  const { save } = useProjectActions();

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
    <div className={styles.shell}>
      <TopBar project={project} />
      <SidePanel Context={module?.Context} />
      <main className={styles.main}>
        {module ? (
          <module.Main />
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
