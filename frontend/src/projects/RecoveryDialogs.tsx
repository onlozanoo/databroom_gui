import { useTranslation } from "react-i18next";

import { useDiscardRecovery, useOpenProject } from "../api/projects";
import type { RecoverableProject } from "../api/types";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { useProjectActions, type RecoveryQuestion } from "./actions";

/** A project was opened that has unsaved changes from before the app closed: recover them or open what was saved. */
export function RecoverDialog({ question, onClose }: { question: RecoveryQuestion; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { enter } = useProjectActions();
  const open = useOpenProject();
  const { path, discard, name, savedAt, outdated, readable } = question;
  const date = savedAt
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(new Date(savedAt))
    : "—";

  const run = async (recover: boolean) => {
    try {
      const state = await open.mutateAsync({ path, discard, recover });
      onClose();
      enter(state);
    } catch {
      // shown below
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => !isOpen && onClose()}
      title={t("recovery.askTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={buttons.danger} disabled={open.isPending} onClick={() => void run(false)}>
            {t("recovery.openSaved")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={open.isPending || !readable}
            onClick={() => void run(true)}
          >
            {t("recovery.recoverChanges")}
          </button>
        </>
      }
    >
      {open.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, open.error)}
        </p>
      )}
      <p>{readable ? t("recovery.askBody", { name, date }) : t("recovery.askUnreadable", { name })}</p>
      {outdated && <p>{t("recovery.outdated")}</p>}
      <p className={forms.hint}>{t("recovery.openSavedHint")}</p>
    </Dialog>
  );
}

/** Deleting unsaved changes (or a whole quick session) cannot be undone: it is confirmed. */
export function DiscardRecoveryDialog({ item, onClose }: { item: RecoverableProject; onClose: () => void }) {
  const { t } = useTranslation();
  const discard = useDiscardRecovery();
  return (
    <Dialog
      open
      onOpenChange={(isOpen) => !isOpen && onClose()}
      title={t("recovery.discardTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.danger}
            disabled={discard.isPending}
            onClick={() => discard.mutate(item.path, { onSuccess: onClose })}
          >
            {t("recovery.discardAction")}
          </button>
        </>
      }
    >
      {discard.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, discard.error)}
        </p>
      )}
      <p>{item.temporary ? t("recovery.discardSessionBody") : t("recovery.discardBody", { name: item.name })}</p>
      {item.datasets.length > 0 && (
        <p className={forms.hint}>{t("recovery.datasets", { names: item.datasets.join(", ") })}</p>
      )}
    </Dialog>
  );
}
