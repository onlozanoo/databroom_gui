import { useTranslation } from "react-i18next";

import { PreferencesControls } from "../shell/PreferencesControls";
import styles from "./Home.module.css";

export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{t("home.settings")}</h1>
      <p className={styles.muted}>{t("home.settingsIntro")}</p>
      <PreferencesControls />
    </div>
  );
}
