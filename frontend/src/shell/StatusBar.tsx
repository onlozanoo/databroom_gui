import { CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useHealth } from "../api/queries";
import styles from "./StatusBar.module.css";

export function StatusBar() {
  const { t } = useTranslation();
  const health = useHealth();
  const none = t("status.none");

  let connection;
  if (health.isPending) {
    connection = (
      <span className={styles.item}>
        <LoaderCircle size={14} aria-hidden="true" /> {t("status.connecting")}
      </span>
    );
  } else if (health.isError) {
    connection = (
      <span className={`${styles.item} ${styles.error}`}>
        <CircleX size={14} aria-hidden="true" /> {t("status.disconnected")}
      </span>
    );
  } else {
    connection = (
      <span className={styles.item}>
        <CircleCheck size={14} aria-hidden="true" /> {t("status.connected")}
      </span>
    );
  }

  return (
    <footer className={styles.statusbar} aria-label={t("status.label")}>
      <span className={styles.item}>
        {t("status.engine")}: {none}
      </span>
      <span className={styles.item}>
        {t("status.rows")}: {none}
      </span>
      <span className={styles.item}>
        {t("status.columns")}: {none}
      </span>
      <span className={styles.spacer} />
      {health.data && (
        <span className={styles.item} data-testid="core-version">
          {t("status.core", { version: health.data.core_version })}
        </span>
      )}
      <span role="status">{connection}</span>
    </footer>
  );
}
