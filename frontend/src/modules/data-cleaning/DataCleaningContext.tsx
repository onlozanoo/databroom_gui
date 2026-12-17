import { useTranslation } from "react-i18next";

import styles from "../../shell/SidePanel.module.css";

/** Steps of the active dataset (contextual section of the side panel). */
export function DataCleaningContext() {
  const { t } = useTranslation();
  return (
    <section className={styles.section} aria-labelledby="dc-steps">
      <h2 id="dc-steps" className={styles.heading}>
        {t("modules.dataCleaning.steps")}
      </h2>
      <p className={styles.empty}>{t("modules.dataCleaning.noSteps")}</p>
    </section>
  );
}
