import type { TFunction } from "i18next";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useBranchDataset } from "../../api/datasets";
import type { DatasetEntry } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { useHistoryView } from "../../workspace/historyView";

/** The suggested name of a dataset made from the state after ``at`` steps of ``dataset``. */
export function branchName(t: TFunction, dataset: DatasetEntry, at: number) {
  return at === 0
    ? t("branch.defaultNameSource", { name: dataset.name })
    : t("branch.defaultName", { name: dataset.name, k: at });
}

/**
 * "New dataset from here" (decision D3): a new dataset with the same source and a copy of the first ``at``
 * steps. No data is copied, the original does not change and the new dataset becomes the active one.
 */
export function BranchDialog({ dataset, at, onClose }: { dataset: DatasetEntry; at: number; onClose: () => void }) {
  const { t } = useTranslation();
  const branch = useBranchDataset();
  const backToEnd = useHistoryView((state) => state.backToEnd);
  const [name, setName] = useState(() => branchName(t, dataset, at));
  const field = useRef<HTMLInputElement>(null);
  const clean = name.trim();

  const submit = async () => {
    if (!clean || branch.isPending) return;
    try {
      await branch.mutateAsync({ datasetId: dataset.id, at, name: clean });
      backToEnd();
      onClose();
    } catch {
      // shown below
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      initialFocus={field}
      title={at === 0 ? t("branch.titleSource") : t("branch.title", { k: at })}
      description={
        at === 0
          ? t("branch.descriptionSource", { name: dataset.name })
          : t("branch.description", { k: at, name: dataset.name })
      }
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!clean || branch.isPending}
            onClick={() => void submit()}
          >
            {branch.isPending ? t("branch.creating") : t("branch.create")}
          </button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className={forms.field}>
          <span className={forms.label}>{t("branch.name")}</span>
          <input
            ref={field}
            className={forms.input}
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
      </form>
      {branch.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, branch.error)}
        </p>
      )}
    </Dialog>
  );
}
