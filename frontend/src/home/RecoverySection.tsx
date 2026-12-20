import { AlertTriangle, RotateCcw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { RecoverableProject } from "../api/types";
import { useProjectActions, useProjectDialogs } from "../projects/actions";
import buttons from "../ui/buttons.module.css";
import { formatSize } from "../ui/format";
import forms from "../ui/forms.module.css";
import styles from "./Home.module.css";

/**
 * Projects and quick sessions whose changes were not saved before the app closed. Nothing is recovered without
 * asking: each one can be recovered (it opens with its changes, still unsaved) or discarded.
 */
export function RecoverySection({ items }: { items: RecoverableProject[] }) {
  const { t, i18n } = useTranslation();
  const actions = useProjectActions();
  const show = useProjectDialogs((state) => state.show);
  const dateFormat = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="recovery-heading" className={styles.recovery}>
      <h2 id="recovery-heading" className={styles.recoveryTitle}>
        <AlertTriangle size={16} aria-hidden="true" />
        {t("recovery.heading")}
      </h2>
      <p className={styles.recoveryIntro}>{t("recovery.intro")}</p>
      <ul className={styles.recoveryList}>
        {items.map((item) => {
          const name = item.temporary ? t("topbar.quickSession") : item.name;
          const facts = [
            item.saved_at && t("recovery.savedAt", { date: dateFormat.format(new Date(item.saved_at)) }),
            item.datasets.length > 0 && t("recovery.datasets", { names: item.datasets.join(", ") }),
            item.bytes !== null && t("recovery.size", { size: formatSize(item.bytes, i18n.language) }),
          ].filter(Boolean);
          return (
            <li key={item.path} className={styles.recoveryItem}>
              <div className={styles.currentText}>
                <span className={styles.currentName}>{name}</span>
                <span className={styles.recoveryFacts}>{facts.join(" · ")}</span>
                {!item.temporary && <span className={`${forms.path} ${styles.recentPath}`}>{item.path}</span>}
                {item.outdated && <span className={styles.unsaved}>{t("recovery.outdated")}</span>}
                {!item.readable && <span className={styles.unsaved}>{t("recovery.unreadable")}</span>}
              </div>
              <div className={styles.recoveryActions}>
                <button
                  type="button"
                  className={buttons.button}
                  aria-label={t("recovery.discardNamed", { name })}
                  onClick={() => show({ kind: "discardRecovery", item })}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  {t("recovery.discard")}
                </button>
                <button
                  type="button"
                  className={buttons.primary}
                  disabled={!item.readable}
                  aria-label={t("recovery.recoverNamed", { name })}
                  onClick={() => actions.recover(item.path)}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  {t("recovery.recover")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
