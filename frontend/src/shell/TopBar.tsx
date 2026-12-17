import { House, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { NavLink } from "react-router";

import { MODULES } from "../modules/registry";
import { Logo } from "./Logo";
import { SettingsMenu } from "./SettingsMenu";
import styles from "./TopBar.module.css";

export function TopBar() {
  const { t } = useTranslation();
  return (
    <header className={styles.topbar}>
      <div className={styles.brand}>
        <Logo />
        <span className={styles.wordmark}>databroom</span>
      </div>

      <button type="button" className={styles.button} disabled title={t("topbar.homeSoon")}>
        <House size={16} aria-hidden="true" />
        <span>{t("topbar.home")}</span>
      </button>

      <div className={styles.project}>
        <span className="visually-hidden">{t("topbar.project")}: </span>
        <span className={styles.projectName}>{t("topbar.unsavedSession")}</span>
      </div>

      <button type="button" className={styles.button} disabled title={t("topbar.saveSoon")}>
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
