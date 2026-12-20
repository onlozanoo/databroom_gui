import { LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cancelFunction, useFunctionRuns } from "../api/custom";
import buttons from "../ui/buttons.module.css";
import styles from "./Code.module.css";

/** The user's functions running now, for how long, and Cancel. In the status bar and in the dialogs over it. */
export function RunningFunctions() {
  const { t, i18n } = useTranslation();
  const runs = useFunctionRuns();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 });
  return (
    <span className={styles.runningList} data-testid="running-functions">
      {runs.map((run) => (
        <span key={run.id} className={styles.running}>
          <LoaderCircle size={14} aria-hidden="true" className={styles.spin} />
          {t("own.running", { name: run.name, elapsed: number.format(run.elapsed) })}
          <button
            type="button"
            className={`${buttons.button} ${styles.small}`}
            aria-label={t("own.cancelNamed", { name: run.name })}
            onClick={() => void cancelFunction(run.id).catch(() => undefined)}
          >
            {t("runs.cancel")}
          </button>
        </span>
      ))}
    </span>
  );
}
