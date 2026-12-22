import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import { EXPORT_FORMATS, historyRevision, useExportDataset, type ExportFormat, type ExportResult } from "../api/datasets";
import { useProject } from "../api/projects";
import { noteFullFailure, noteSample, useSample } from "../api/samples";
import { errorText } from "../i18n/errors";
import { FolderBrowser } from "../projects/FolderBrowser";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { useSampleText } from "./sampleDraft";
import { useWorkspaceDialogs } from "./store";
import styles from "./Workspace.module.css";

const EXTENSIONS: Record<ExportFormat, string> = { csv: ".csv", xlsx: ".xlsx", json: ".json", parquet: ".parquet" };

/**
 * Write the dataset's data to a file chosen here (CSV, Excel, JSON or Parquet, written by Core): its current
 * state, or the earlier state being viewed (``at`` steps). The file is not added to the project. An existing
 * file is replaced only after confirming. A dataset that works on a sample is exported whole.
 */
export function ExportDataDialog({ datasetId, at, onClose }: { datasetId: string; at: number | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const project = useProject();
  const dataset = project.data?.manifest.datasets.find((entry) => entry.id === datasetId);
  const datasetName = dataset?.name ?? "";
  const stepCount = dataset?.steps.length ?? 0;
  const { exportFolder, setExportFolder } = useWorkspaceDialogs();
  const run = useExportDataset();
  const queryClient = useQueryClient();
  const sample = useSample(dataset);
  const describe = useSampleText();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const [name, setName] = useState(datasetName);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [folder, setFolder] = useState<string | null>(exportFolder);
  const [listed, setListed] = useState<string | null>(null);
  const [replace, setReplace] = useState<string | null>(null);
  const [done, setDone] = useState<ExportResult | null>(null);

  const reset = () => {
    setReplace(null);
    run.reset();
  };

  const submit = async () => {
    const clean = name.trim();
    if (!clean || !listed || run.isPending) return;
    try {
      const result = await run.mutateAsync({
        datasetId,
        folder: listed,
        name: clean,
        format,
        at,
        ...(replace ? { overwrite: true } : {}),
      });
      if (at === null && dataset) noteSample(queryClient, datasetId, historyRevision(dataset), result.sample);
      setDone(result);
    } catch (error) {
      noteFullFailure(queryClient, error);
      if (error instanceof ApiError && error.code === "file_exists") setReplace(error.path ?? clean);
    }
  };

  const state =
    at === null
      ? t("exportData.currentState", { dataset: datasetName })
      : at === 0
        ? t("exportData.sourceState", { dataset: datasetName, n: stepCount })
        : t("exportData.stepState", { dataset: datasetName, k: at, n: stepCount });

  if (done) {
    return (
      <Dialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t("exportData.title")}
        footer={
          <button type="button" className={buttons.primary} onClick={onClose}>
            {t("common.close")}
          </button>
        }
      >
        <p role="status">
          {t("exportData.done", { rows: number.format(done.rows), columns: number.format(done.columns) })}
        </p>
        <p className={`${forms.hint} ${forms.path}`}>{done.written}</p>
      </Dialog>
    );
  }

  const exists = replace !== null;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("exportData.title")}
      description={state}
      width={760}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={exists ? buttons.danger : buttons.primary}
            disabled={!name.trim() || !listed || run.isPending}
            onClick={() => void submit()}
          >
            {run.isPending ? t(sample ? "exportData.processing" : "exportData.exporting") : exists ? t("exportData.replace") : t("exportData.export")}
          </button>
        </>
      }
    >
      <FolderBrowser
        path={folder}
        mode="folder"
        onNavigate={(path) => {
          setFolder(path);
          reset();
        }}
        onListing={(listing) => {
          setListed(listing?.path ?? null);
          if (listing) setExportFolder(listing.path);
        }}
      />

      <form
        className={styles.options}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className={forms.field}>
          <label className={forms.label} htmlFor="export-name">
            {t("exportData.name")}
          </label>
          <input
            id="export-name"
            className={forms.input}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              reset();
            }}
          />
          <p className={forms.hint}>{t("exportData.nameHint", { extension: EXTENSIONS[format] })}</p>
        </div>
        <fieldset className={styles.choice}>
          <legend className={forms.label}>{t("exportData.format")}</legend>
          {EXPORT_FORMATS.map((option) => (
            <label key={option} className={styles.check}>
              <input
                type="radio"
                name="export-format"
                value={option}
                checked={format === option}
                onChange={() => {
                  setFormat(option);
                  reset();
                }}
              />
              <span>{t(`exportData.format_${option}`)}</span>
            </label>
          ))}
        </fieldset>
      </form>

      <p className={forms.hint}>{t("exportData.notAdded")}</p>
      {sample && <p className={forms.hint}>{t("exportData.fromSample", { sample: describe(sample) })}</p>}
      {exists && (
        <p role="alert" className={styles.warning}>
          {t("exportData.exists", { path: replace })}
        </p>
      )}
      {run.isError && !exists && (
        <p role="alert" className={forms.error}>
          {errorText(t, run.error)}
        </p>
      )}
    </Dialog>
  );
}
