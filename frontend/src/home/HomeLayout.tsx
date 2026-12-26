import { Blocks, BookOpen, FolderOpen, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet } from "react-router";

import { Logo } from "../shell/Logo";
import { SettingsMenu } from "../shell/SettingsMenu";
import styles from "./Home.module.css";

const NAV = [
  { to: "/", key: "home.projects", icon: FolderOpen, end: true },
  { to: "/modules", key: "home.modules", icon: Blocks, end: false },
  { to: "/guide", key: "guide.title", icon: BookOpen, end: false },
  { to: "/settings", key: "home.settings", icon: Settings, end: false },
];

/** Home (DESIGN_GUIDE section 5): top bar with logo and Preferences, side navigation, content. */
export function HomeLayout() {
  const { t } = useTranslation();
  return (
    <div className={styles.home}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <Logo />
          <span className={styles.wordmark}>databroom</span>
        </div>
        <span className={styles.tagline}>{t("app.tagline")}</span>
        <div className={styles.end}>
          <SettingsMenu label={t("topbar.preferences")} />
        </div>
      </header>
      <nav className={styles.nav} aria-label={t("home.navLabel")}>
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => (isActive ? `${styles.navItem} ${styles.active}` : styles.navItem)}
          >
            <item.icon size={16} aria-hidden="true" />
            {t(item.key)}
          </NavLink>
        ))}
      </nav>
      <main className={styles.content}>
        <Outlet />
      </main>
    </div>
  );
}
