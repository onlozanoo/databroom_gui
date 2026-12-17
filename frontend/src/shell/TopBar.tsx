import { House, Pencil, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { NavLink, useNavigate } from "react-router";

import type { ProjectState } from "../api/types";
import { MODULES } from "../modules/registry";
import { useProjectActions } from "../projects/actions";
import { Logo } from "./Logo";
import { SettingsMenu } from "./SettingsMenu";
import styles from "./TopBar.module.css";

export function TopBar({ project }: { project: ProjectState }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const actions = useProjectActions();
  const name = project.temporary ? t("topbar.quickSession") : project.summary.name;

  return (
    <header className={styles.topbar}>
      <div className={styles.brand}>
        <Logo />
        <span className={styles.wordmark}>databroom</span>
      </div>

      <button type="button" className={styles.button} onClick={() => navigate("/")}>
        <House size={16} aria-hidden="true" />
        <span>{t("topbar.home")}</span>
      </button>

      <div className={styles.project}>
        <span className="visually-hidden">{t("topbar.project")}: </span>
        {project.temporary ? (
          <span className={styles.projectName}>{name}</span>
        ) : (
          <button
            type="button"
            className={styles.projectButton}
            onClick={actions.rename}
            title={`${t("topbar.renameProject")} — ${project.path}`}
          >
            <span className={styles.projectName}>{name}</span>
            <Pencil size={12} aria-hidden="true" />
          </button>
        )}
        {project.dirty && (
          <span className={styles.unsaved} role="status">
            <span aria-hidden="true">●</span> {t("topbar.unsaved")}
          </span>
        )}
      </div>

      <button
        type="button"
        className={styles.button}
        onClick={() => void actions.save()}
        disabled={actions.saving || (!project.dirty && !project.temporary)}
        title={t("topbar.saveShortcut")}
      >
        <Save size={16} aria-hidden="true" />
        <span>{t("topbar.save")}</span>
      </button>

      <nav className={styles.modules} aria-label={t("topbar.modules")}>
        {MODULES.map((module) => (
          <NavLink
            key={module.id}
            to={`/m/${module.id}`}
            className={({ isActive }) => (isActive ? `${styles.module} ${styles.active}` : styles.module)}
          >
            <module.icon size={16} aria-hidden="true" />
            <span>{t(module.titleKey)}</span>
          </NavLink>
        ))}
      </nav>

      <div className={styles.end}>
        <SettingsMenu />
      </div>
    </header>
  );
}
