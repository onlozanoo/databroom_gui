import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useProject } from "../api/projects";
import { MODULES } from "../modules/registry";
import buttons from "../ui/buttons.module.css";
import styles from "./Home.module.css";

export function ModulesPage() {
  const { t } = useTranslation();
  const project = useProject();
  const navigate = useNavigate();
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
            {project.data ? (
              <button
                type="button"
                className={buttons.button}
                aria-label={t("home.openModule", { module: t(module.titleKey) })}
                onClick={() => navigate(`/m/${module.id}`)}
              >
                {t("home.open")}
              </button>
            ) : (
              <span className={styles.badge}>{t("home.moduleAvailable")}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
