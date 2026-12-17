import { useTranslation } from "react-i18next";

import { MODULES } from "../modules/registry";
import styles from "./Home.module.css";

export function ModulesPage() {
  const { t } = useTranslation();
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{t("home.modules")}</h1>
      <p className={styles.muted}>{t("home.modulesIntro")}</p>
      <ul className={styles.cards}>
        {MODULES.map((module) => (
          <li key={module.id} className={styles.card}>
            <module.icon size={20} aria-hidden="true" />
            <div>
              <h2 className={styles.cardTitle}>{t(module.titleKey)}</h2>
              <p className={styles.muted}>{t(module.descriptionKey)}</p>
            </div>
            <span className={styles.badge}>{t("home.moduleAvailable")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
