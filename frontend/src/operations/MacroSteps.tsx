import { useTranslation } from "react-i18next";

import type { MacroStep } from "../api/types";
import { stepDetail } from "./detail";
import styles from "./OperationForm.module.css";
import { useStepTitle } from "./titles";

/** What a macro does: its steps, with the values they would run with. */
export function MacroSteps({ steps }: { steps: MacroStep[] }) {
  const { t } = useTranslation();
  const stepTitle = useStepTitle();
  return (
    <details className={styles.exampleBox}>
      <summary>{t("own.macro.contains", { count: steps.length })}</summary>
      <ol className={styles.macroSteps}>
        {steps.map((step, index) => (
          <li key={index}>
            {stepTitle(step)}
            <span className={styles.macroDetail}>{stepDetail(step)}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
