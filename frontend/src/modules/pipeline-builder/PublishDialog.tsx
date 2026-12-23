/** Write the results of a complete run to files, and open one in Data Cleaning. */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { ApiError } from "../../api/client";
import { EXPORT_FORMATS, useImportDataset, type ExportFormat } from "../../api/datasets";
import { publishRun, runsKey, type WorkflowRun } from "../../api/workflowRuns";
import { errorText } from "../../i18n/errors";
import { FolderBrowser } from "../../projects/FolderBrowser";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./Results.module.css";

interface Chosen {
  checked: boolean;
  name: string;
  format: ExportFormat;
}

export function PublishDialog({ project, workflow, run, onClose }: {
  project: string; workflow: string; run: WorkflowRun; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { exportFolder, setExportFolder } = useWorkspaceDialogs();
  const number = new Intl.NumberFormat(i18n.language);
  // the run it was opened with: a newer one does not change what is written
  const [shown] = useState(run);
  const [outputs, setOutputs] = useState<Record<string, Chosen>>(() => Object.fromEntries(
    Object.entries(shown.outputs)
      .filter(([id]) => shown.nodes.some((node) => node.node_id === id && node.status === "success" && !node.stale))
      .map(([id, name]) => [id, { checked: true, name, format: "csv" as const }]),
  ));
  const [folder, setFolder] = useState<string | null>(exportFolder);
  const [listed, setListed] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const partial = shown.status === "partial";
  const [accepted, setAccepted] = useState(false);
  const [written, setWritten] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const importing = useImportDataset();

  const reset = () => {
    setReplace(false);
    setError(null);
  };
  const change = (id: string, values: Partial<Chosen>) => {
    setOutputs((all) => ({ ...all, [id]: { ...all[id], ...values } }));
    reset();
  };
  const chosen = Object.entries(outputs).filter(([, item]) => item.checked);
  const ready = Boolean(listed) && (!partial || accepted) && chosen.length > 0 && chosen.every(([, item]) => item.name.trim());
  const submit = async () => {
    if (!ready || pending) return;
    setPending(true);
    setError(null);
    try {
      const targets = Object.fromEntries(chosen.map(([id, { name, format }]) => [id, { folder: listed!, name: name.trim(), format }]));
      setWritten((await publishRun(workflow, shown.run_id, targets, replace, partial)).written);
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "workflow_file_exists") setReplace(true);
      else setError(failure);
    } finally {
      setPending(false);
      void client.invalidateQueries({ queryKey: runsKey(project, workflow) }); // the record of the run says what it wrote
    }
  };
  const open = async (id: string, path: string) => {
    if (importing.isPending) return;
    try {
      await importing.mutateAsync({ path, copy: false, name: outputs[id].name.trim() });
      onClose();
      void navigate("/m/data-cleaning");
    } catch {
      // shown below
    }
  };
  const failed = error ?? importing.error;
  const failure = failed ? <p role="alert" className={forms.error}>{errorText(t, failed)}</p> : null;

  if (written) {
    return (
      <Dialog
        open
        onOpenChange={(isOpen) => !isOpen && onClose()}
        title={t("pipeline.publishTitle")}
        footer={<button type="button" className={buttons.primary} onClick={onClose}>{t("common.close")}</button>}
      >
        <p role="status">{t("pipeline.published", { count: Object.keys(written).length })}</p>
        <ul className={styles.written}>
          {Object.entries(written).map(([id, path]) => (
            <li key={id}>
              <span className={forms.path}>{path}</span>
              <button
                type="button"
                className={buttons.button}
                disabled={importing.isPending}
                aria-label={t("pipeline.openNamed", { name: outputs[id].name })}
                onClick={() => void open(id, path)}
              >
                {t("pipeline.openInCleaning")}
              </button>
            </li>
          ))}
        </ul>
        <p className={forms.hint}>{t("pipeline.openHint")}</p>
        {failure}
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(isOpen) => !isOpen && onClose()}
      title={t("pipeline.publishTitle")}
      description={t("pipeline.publishHint")}
      width={760}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button
            type="button"
            className={replace ? buttons.danger : buttons.primary}
            disabled={!ready || pending}
            onClick={() => void submit()}
          >
            {t(pending ? "exportData.exporting" : replace ? "exportData.replace" : "pipeline.publishAction")}
          </button>
        </>
      }
    >
      {partial && (
        <div className={styles.partial}>
          <p>{t("pipeline.publishPartial")}</p>
          <label className={styles.output}>
            <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
            <span>{t("pipeline.publishPartialAccept")}</span>
          </label>
        </div>
      )}
      <ul className={styles.outputs}>
        {Object.entries(outputs).map(([id, item]) => {
          const name = shown.outputs[id];
          const rows = shown.nodes.find((node) => node.node_id === id)?.rows ?? 0;
          return (
            <li key={id}>
              <label className={styles.output}>
                <input type="checkbox" checked={item.checked} onChange={(event) => change(id, { checked: event.target.checked })} />
                <span>{name} · {t("pipeline.rowCount", { count: rows, total: number.format(rows) })}</span>
              </label>
              <input
                className={forms.input}
                aria-label={t("pipeline.fileNameOf", { name })}
                disabled={!item.checked}
                value={item.name}
                onChange={(event) => change(id, { name: event.target.value })}
              />
              <select
                className={forms.input}
                aria-label={t("pipeline.formatOf", { name })}
                disabled={!item.checked}
                value={item.format}
                onChange={(event) => change(id, { format: event.target.value as ExportFormat })}
              >
                {EXPORT_FORMATS.map((format) => <option key={format} value={format}>{t(`exportData.format_${format}`)}</option>)}
              </select>
            </li>
          );
        })}
      </ul>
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
      {replace && <p role="alert" className={forms.error}>{t("pipeline.publishExists")}</p>}
      {failure}
    </Dialog>
  );
}
