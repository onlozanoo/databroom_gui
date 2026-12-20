import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useProject } from "../api/projects";
import { useSample, useSetSample, useSourceRows } from "../api/samples";
import type { DatasetEntry } from "../api/types";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { newSeed, readDraft, type SampleDraft } from "./sampleDraft";
import { SampleRows } from "./SampleRows";

/** Change the rows of its file a dataset works on; its steps run again on them. */
export function SampleDialog({ datasetId, onClose }: { datasetId: string; onClose: () => void }) {
  const project = useProject();
  const dataset = project.data?.manifest.datasets.find((entry) => entry.id === datasetId);
  return dataset ? <SampleForm dataset={dataset} onClose={onClose} /> : null;
}

function SampleForm({ dataset, onClose }: { dataset: DatasetEntry; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const sample = useSample(dataset);
  const source = useSourceRows(dataset.id);
  const setSample = useSetSample();
  const number = new Intl.NumberFormat(i18n.language);
  const [draft, setDraft] = useState<SampleDraft | null>(null); // null = not touched: the current rows
  const [suggestedSeed] = useState(newSeed);
  const total = source.data?.rows ?? null;
  const current: SampleDraft = sample
    ? { text: number.format(sample.rows), take: sample.take, seed: String(sample.seed ?? suggestedSeed) }
    : { text: total ? number.format(total) : t("sample.all"), take: "first", seed: suggestedSeed };
  const shown = draft ?? current;
  const request = readDraft(shown, total, t("sample.all"));

  const submit = async () => {
    if (!request || setSample.isPending) return;
    try {
      await setSample.mutateAsync({ datasetId: dataset.id, ...request });
      onClose();
    } catch {
      // shown below
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("sample.dialogTitle")}
      description={t("sample.dialogIntro", { dataset: dataset.name })}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!request || source.isPending || setSample.isPending}
            onClick={() => void submit()}
          >
            {setSample.isPending ? t("sample.applying") : t("sample.apply")}
          </button>
        </>
      }
    >
      {source.isPending ? (
        <p role="status" className={forms.hint}>
          {t("sample.counting")}
        </p>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <SampleRows total={total} value={shown} onChange={setDraft} />
        </form>
      )}
      {(source.isError || setSample.isError) && (
        <p role="alert" className={forms.error}>
          {errorText(t, setSample.error ?? source.error)}
        </p>
      )}
    </Dialog>
  );
}
