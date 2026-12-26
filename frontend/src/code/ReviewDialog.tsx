import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useTrustFunctions } from "../api/custom";
import { HelpLink } from "../wiki/HelpLink";
import { untrustedIn, useReview, type UntrustedFunction } from "../api/review";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { CodeEditor } from "../ui/CodeEditor";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import workspace from "../workspace/Workspace.module.css";
import styles from "./Code.module.css";

/**
 * Asked before running a function that did not come from this computer: its code, read only (long lines wrap, so
 * nothing is out of sight to the right), and what allowing it means. Allowing is remembered here for that exact code. Rendered once by the app; see ``useReview``.
 */
export function ReviewDialog() {
  const functions = useReview((state) => state.functions);
  if (!functions) return null;
  return <Review key={functions.map((item) => item.sha256).join()} functions={functions} />;
}

function Review({ functions }: { functions: UntrustedFunction[] }) {
  const { t } = useTranslation();
  const answer = useReview((state) => state.answer);
  const trust = useTrustFunctions();
  const [checked, setChecked] = useState(false);
  const title = t("own.reviewTitle", { count: functions.length, name: functions[0].name });
  const allow = async () => {
    try {
      await trust.mutateAsync(functions.map((item) => item.sha256));
      answer(true);
    } catch {
      // shown below
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && answer(false)}
      title={title}
      help={<HelpLink topic="dialog.review" about={title} apart />}
      description={t("own.reviewBody")}
      width={760}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={() => answer(false)}>
            {t("own.reviewNo")}
          </button>
          <button type="button" className={buttons.primary} disabled={!checked || trust.isPending} onClick={() => void allow()}>
            {t("own.reviewYes")}
          </button>
        </>
      }
    >
      {functions.map((item) => (
        <section key={item.sha256} className={styles.reviewed}>
          <h3 className={forms.label}>{item.name}</h3>
          <div className={styles.reviewedCode}>
            <CodeEditor value={item.source} language="pandas" label={t("own.codeOf", { name: item.name })} readOnly wrap />
          </div>
        </section>
      ))}
      <p className={workspace.warning}>{t("own.reviewRisk")}</p>
      <p className={forms.hint}>{t("own.reviewRemember")}</p>
      <label className={`${workspace.check} ${styles.reviewCheck}`}>
        <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
        <span>{t("own.reviewCheck")}</span>
      </label>
      {trust.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, trust.error)}
        </p>
      )}
    </Dialog>
  );
}

/** "Review code" for an error or a failing step that waits for the user to allow some code (nothing otherwise). */
export function ReviewButton({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const ask = useReview((state) => state.ask);
  const functions = untrustedIn(error);
  if (!functions) return null;
  return (
    <button type="button" className={buttons.button} onClick={() => void ask(functions)}>
      {t("own.review")}
    </button>
  );
}
