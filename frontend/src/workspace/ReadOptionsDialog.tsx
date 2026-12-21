import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useSetRead } from "../api/datasets";
import { useProject } from "../api/projects";
import { useSample } from "../api/samples";
import type { DataSource, DatasetEntry, EngineChoice } from "../api/types";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import styles from "./ImportDialog.module.css";
import { FilePreview, ReadFields, useReadForm } from "./ReadForm";
import { newSeed } from "./sampleDraft";
import { ENGINES } from "./store";

const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

/** Read an imported dataset in another way: separator, encoding, sheet, rows and engine, with a live preview. */
export function ReadOptionsDialog({ datasetId, onClose }: { datasetId: string; onClose: () => void }) {
  const project = useProject();
  const manifest = project.data?.manifest;
  const dataset = manifest?.datasets.find((entry) => entry.id === datasetId);
  const source = dataset?.source ? manifest?.sources[dataset.source] : undefined;
  if (!manifest || !dataset || !source) return null;
  const settings = manifest.settings as { engine?: EngineChoice } | undefined;
  const projectEngine = settings?.engine && ENGINES.includes(settings.engine) ? settings.engine : "auto";
  return <ReadOptionsForm dataset={dataset} source={source} projectEngine={projectEngine} onClose={onClose} />;
}

interface FormProps {
  dataset: DatasetEntry;
  source: DataSource;
  projectEngine: EngineChoice;
  onClose: () => void;
}

/**
 * The form starts from how the dataset reads its source now. On Apply its steps are kept and run again on the data
 * read; one that fails is kept and marked, like after a change in the history. Undo puts the earlier way back.
 */
function ReadOptionsForm({ dataset, source, projectEngine, onClose }: FormProps) {
  const { t, i18n } = useTranslation();
  const setRead = useSetRead();
  const sample = useSample(dataset);
  const options = source.read_options ?? {};
  const [seed] = useState(newSeed);
  const form = useReadForm({ dataset_id: dataset.id }, source.file_type, {
    sep: text(options.sep),
    encoding: text(options.encoding),
    sheet: text(options.sheet_name),
    engine: dataset.engine ?? projectEngine,
    everyRow: !sample,
    sample: sample
      ? { text: new Intl.NumberFormat(i18n.language).format(sample.rows), take: sample.take,
          seed: String(sample.seed ?? seed) }
      : null,
  });
  const name = fileName(source.converted_from ?? source.path);

  const submit = async () => {
    if (!form.ready || !form.request || setRead.isPending) return;
    try {
      await setRead.run({ datasetId: dataset.id, ...form.options, sample: form.request, engine: form.engine });
      onClose();
    } catch {
      // shown below from setRead.error
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("readOptions.title", { dataset: dataset.name })}
      description={t("readOptions.intro", { file: name })}
      width={960}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!form.ready || !form.request || setRead.isPending}
            onClick={() => void submit()}
          >
            {setRead.isPending ? t("readOptions.applying") : t("readOptions.apply")}
          </button>
        </>
      }
    >
      <div className={styles.layout}>
        <form
          className={styles.options}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <ReadFields form={form} />
          {dataset.steps.length > 0 && <p className={forms.hint}>{t("readOptions.steps", { count: dataset.steps.length })}</p>}
        </form>
        <FilePreview form={form} />
      </div>

      {setRead.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, setRead.error)}
        </p>
      )}
    </Dialog>
  );
}
