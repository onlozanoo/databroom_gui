/** The results of a run written to files, and one of them opened in Data Cleaning. */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { ApiError } from "../../api/client";
import { EXPORT_FORMATS, useImportDataset, type ExportFormat } from "../../api/datasets";
import { publishRun, runsKey, type WorkflowRun } from "../../api/workflowRuns";
import { FolderBrowser } from "../../projects/FolderBrowser";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { useWorkspaceDialogs } from "../../workspace/store";
import { Chosen, type Destination, type Publishable } from "./publishable";
import styles from "./Results.module.css";

interface Target {
  checked: boolean;
  name: string;
  format: ExportFormat;
}

export function useFiles({ project, workflow, run, items, onClose }: {
  project: string; workflow: string; run: WorkflowRun; items: Publishable[]; onClose: () => void;
}): Destination {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { exportFolder, setExportFolder } = useWorkspaceDialogs();
  const [targets, setTargets] = useState<Record<string, Target>>(() => Object.fromEntries(
    items.map(({ id, name }) => [id, { checked: true, name, format: "csv" as const }]),
  ));
  const [folder, setFolder] = useState<string | null>(exportFolder);
  const [listed, setListed] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const [written, setWritten] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const importing = useImportDataset();

  const reset = () => {
    setReplace(false);
    setError(null);
  };
  const change = (id: string, values: Partial<Target>) => {
    setTargets((all) => ({ ...all, [id]: { ...all[id], ...values } }));
    reset();
  };
  const chosen = Object.entries(targets).filter(([, item]) => item.checked);
  const open = async (id: string, path: string) => {
    if (importing.isPending) return;
    try {
      await importing.mutateAsync({ path, copy: false, name: targets[id].name.trim() });
      onClose();
      void navigate("/m/data-cleaning");
    } catch {
      // ``error`` says it
    }
  };
  return {
    hint: t("pipeline.publishHint"),
    action: t(pending ? "exportData.exporting" : replace ? "exportData.replace" : "pipeline.publishAction"),
    replaces: replace,
    ready: Boolean(listed) && chosen.length > 0 && chosen.every(([, item]) => item.name.trim()),
    pending,
    error: error ?? importing.error,
    submit: async (partial) => {
      setPending(true);
      setError(null);
      try {
        const files = Object.fromEntries(chosen.map(([id, { name, format }]) => [id, { folder: listed!, name: name.trim(), format }]));
        setWritten((await publishRun(workflow, run.run_id, files, replace, partial)).written);
      } catch (failure) {
        if (failure instanceof ApiError && failure.code === "workflow_file_exists") setReplace(true);
        else setError(failure);
      } finally {
        setPending(false);
        void client.invalidateQueries({ queryKey: runsKey(project, workflow) }); // the record of the run says what it wrote
      }
    },
    fields: (
      <>
        <ul className={styles.outputs}>
          {items.map((item) => {
            const target = targets[item.id];
            return (
              <li key={item.id}>
                <Chosen item={item} checked={target.checked} onChange={(checked) => change(item.id, { checked })} />
                <input
                  className={forms.input}
                  aria-label={t("pipeline.fileNameOf", { name: item.name })}
                  disabled={!target.checked}
                  value={target.name}
                  onChange={(event) => change(item.id, { name: event.target.value })}
                />
                <select
                  className={forms.input}
                  aria-label={t("pipeline.formatOf", { name: item.name })}
                  disabled={!target.checked}
                  value={target.format}
                  onChange={(event) => change(item.id, { format: event.target.value as ExportFormat })}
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
      </>
    ),
    done: written && (
      <>
        <p role="status">{t("pipeline.published", { count: Object.keys(written).length })}</p>
        <ul className={styles.written}>
          {Object.entries(written).map(([id, path]) => (
            <li key={id}>
              <span className={forms.path}>{path}</span>
              <button
                type="button"
                className={buttons.button}
                disabled={importing.isPending}
                aria-label={t("pipeline.openNamed", { name: targets[id].name })}
                onClick={() => void open(id, path)}
              >
                {t("pipeline.openInCleaning")}
              </button>
            </li>
          ))}
        </ul>
        <p className={forms.hint}>{t("pipeline.openHint")}</p>
      </>
    ),
  };
}
