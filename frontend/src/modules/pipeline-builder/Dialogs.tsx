import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useCreateWorkflow, useRemoveWorkflow } from "../../api/workflows";
import { Failure } from "../../projects/bundleParts";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import type { Added } from "./TransferDialogs";

function Cancel({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return <button type="button" className={buttons.button} onClick={onClick}>{t("common.cancel")}</button>;
}

export function NewWorkflowDialog({ onAdded, onClose }: { onAdded: (state: Added) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const create = useCreateWorkflow();
  const [name, setName] = useState("");
  const submit = async () => {
    if (!name.trim() || create.isPending) return;
    try {
      onAdded(await create.mutateAsync({ name: name.trim() }));
    } catch {
      // shown below
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipeline.newTitle")}
      footer={
        <>
          <Cancel onClick={onClose} />
          <button type="button" className={buttons.primary} disabled={!name.trim() || create.isPending} onClick={() => void submit()}>
            {t("pipeline.create")}
          </button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className={forms.field}>
          <span className={forms.label}>{t("pipeline.name")}</span>
          <input className={forms.input} value={name} maxLength={100} autoFocus onChange={(event) => setName(event.target.value)} />
        </label>
      </form>
      <Failure error={create.error} />
    </Dialog>
  );
}

export function DeleteWorkflowDialog(
  { id, name, onRemoved, onClose }: { id: string; name: string; onRemoved: () => void; onClose: () => void },
) {
  const { t } = useTranslation();
  const remove = useRemoveWorkflow();
  const submit = async () => {
    try {
      await remove.mutateAsync({ id });
      onRemoved();
    } catch {
      // shown below
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipeline.deleteTitle")}
      description={t("pipeline.deleteIntro", { name })}
      footer={
        <>
          <Cancel onClick={onClose} />
          <button type="button" className={buttons.danger} disabled={remove.isPending} onClick={() => void submit()}>
            {t("pipeline.delete")}
          </button>
        </>
      }
    >
      <Failure error={remove.error} />
    </Dialog>
  );
}
