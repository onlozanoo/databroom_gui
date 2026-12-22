import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import { useProject } from "../api/projects";
import { useApplyPipeline, useSavePipeline, type PipelineWarning } from "../api/pipelines";
import type { DataFileEntry, PipelineEntry } from "../api/types";
import { errorText } from "../i18n/errors";
import { FolderBrowser } from "../projects/FolderBrowser";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { useWorkspaceDialogs } from "./store";
import styles from "./Workspace.module.css";

function useDatasetName(datasetId: string): string {
  const project = useProject();
  return project.data?.manifest.datasets.find((dataset) => dataset.id === datasetId)?.name ?? "";
}

/** Steps that tie a pipeline to this project's data (decision D8): changes made by hand and combined datasets. */
function useDependencies(datasetId: string): { edits: number; removals: number; combines: boolean } {
  const project = useProject();
  const steps = project.data?.manifest.datasets.find((dataset) => dataset.id === datasetId)?.steps ?? [];
  const enabled = steps.filter((step) => step.enabled !== false);
  return {
    edits: enabled.filter((step) => step.function === "edit_cells").length,
    removals: enabled.filter((step) => step.function === "remove_rows").length,
    combines: enabled.some((step) => step.function === "join" || step.function === "concat"),
  };
}

function warningText(t: ReturnType<typeof useTranslation>["t"], warning: PipelineWarning): string {
  return warning.code === "snapshots"
    ? t("pipelines.warnSnapshots", { count: warning.aliases.length, aliases: warning.aliases.join(", ") })
    : t(warning.code === "remove_rows" ? "pipelines.warnRows" : "pipelines.warnEdits", { count: warning.count });
}

/**
 * Save the dataset's steps as a Core pipeline: in the project's pipelines/ folder (listed in the
 * Pipelines section) or exported to another folder. An existing file is replaced only after confirming.
 */
export function SavePipelineDialog({ datasetId, onClose }: { datasetId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const datasetName = useDatasetName(datasetId);
  const { pipelineFolder, setPipelineFolder } = useWorkspaceDialogs();
  const save = useSavePipeline();
  const [name, setName] = useState(datasetName);
  const [target, setTarget] = useState<"project" | "folder">("project");
  const [folder, setFolder] = useState<string | null>(pipelineFolder);
  const [listed, setListed] = useState<string | null>(null);
  const [replace, setReplace] = useState<string | null>(null);
  const [written, setWritten] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<PipelineWarning[]>([]);
  const dependencies = useDependencies(datasetId);

  const reset = () => {
    setReplace(null);
    save.reset();
  };

  const submit = async () => {
    const clean = name.trim();
    if (!clean || save.isPending) return;
    try {
      const state = await save.mutateAsync({
        dataset_id: datasetId,
        name: clean,
        ...(target === "folder" && listed ? { folder: listed } : {}),
        ...(replace ? { overwrite: true } : {}),
      });
      setWritten(state.written);
      setWarnings(state.warnings ?? []);
    } catch (error) {
      if (error instanceof ApiError && error.code === "file_exists") setReplace(error.path ?? clean);
    }
  };

  if (written) {
    return (
      <Dialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t("pipelines.saveTitle")}
        footer={
          <button type="button" className={buttons.primary} onClick={onClose}>
            {t("common.close")}
          </button>
        }
      >
        <p role="status">{t("pipelines.saved")}</p>
        <p className={`${forms.hint} ${forms.path}`}>{written}</p>
        {warnings.map((warning) => (
          <p key={warning.code} className={styles.warning}>
            {warningText(t, warning)}
          </p>
        ))}
      </Dialog>
    );
  }

  const exists = replace !== null;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipelines.saveTitle")}
      description={t("pipelines.saveIntro", { dataset: datasetName })}
      width={target === "folder" ? 760 : 520}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={exists ? buttons.danger : buttons.primary}
            disabled={!name.trim() || save.isPending || (target === "folder" && !listed)}
            onClick={() => void submit()}
          >
            {exists ? t("pipelines.replace") : t("pipelines.save")}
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
        <div className={forms.field}>
          <label className={forms.label} htmlFor="pipeline-name">
            {t("pipelines.name")}
          </label>
          <input
            id="pipeline-name"
            className={forms.input}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              reset();
            }}
          />
          <p className={forms.hint}>{t("pipelines.nameHint")}</p>
        </div>
        {(dependencies.edits > 0 || dependencies.removals > 0 || dependencies.combines) && (
          <p className={styles.warning}>
            {[
              dependencies.combines ? t("pipelines.dependsSnapshots") : "",
              dependencies.edits ? t("pipelines.dependsEdits", { count: dependencies.edits }) : "",
              dependencies.removals ? t("pipelines.dependsRows", { count: dependencies.removals }) : "",
            ].filter(Boolean).join(" ")}
          </p>
        )}
        <fieldset className={styles.choice}>
          <legend className={forms.label}>{t("pipelines.where")}</legend>
          <label className={styles.check}>
            <input
              type="radio"
              name="pipeline-target"
              checked={target === "project"}
              onChange={() => {
                setTarget("project");
                reset();
              }}
            />
            <span>{t("pipelines.inProject")}</span>
          </label>
          <label className={styles.check}>
            <input
              type="radio"
              name="pipeline-target"
              checked={target === "folder"}
              onChange={() => {
                setTarget("folder");
                reset();
              }}
            />
            <span>{t("pipelines.inFolder")}</span>
          </label>
        </fieldset>
      </form>

      {target === "folder" && (
        <FolderBrowser
          path={folder}
          mode="folder"
          onNavigate={(path) => {
            setFolder(path);
            reset();
          }}
          onListing={(listing) => {
            setListed(listing?.path ?? null);
            if (listing) setPipelineFolder(listing.path);
          }}
        />
      )}

      {exists && (
        <p role="alert" className={styles.warning}>
          {t("pipelines.exists", { path: replace })}
        </p>
      )}
      {save.isError && !exists && (
        <p role="alert" className={forms.error}>
          {errorText(t, save.error)}
        </p>
      )}
    </Dialog>
  );
}

/**
 * Append a pipeline's steps to the dataset and run them on the full data. ``pipeline`` = one of the
 * project; without it a pipeline file is chosen here. All or nothing: a failing step adds no step.
 */
export function ApplyPipelineDialog({
  datasetId,
  pipeline,
  onClose,
}: {
  datasetId: string;
  pipeline?: PipelineEntry;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const datasetName = useDatasetName(datasetId);
  const { pipelineFolder, setPipelineFolder } = useWorkspaceDialogs();
  const run = useApplyPipeline();
  const [folder, setFolder] = useState<string | null>(pipelineFolder);
  const [file, setFile] = useState<DataFileEntry | null>(null);

  const submit = async (chosen: DataFileEntry | null = file) => {
    if (run.isPending || (!pipeline && !chosen)) return;
    try {
      await run.apply(
        pipeline ? { dataset_id: datasetId, pipeline_id: pipeline.id } : { dataset_id: datasetId, path: chosen!.path },
      );
      onClose();
    } catch {
      // shown below
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipelines.applyTitle")}
      description={t("pipelines.applyIntro", { dataset: datasetName })}
      width={pipeline ? 520 : 760}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={run.isPending || (!pipeline && !file)}
            onClick={() => void submit()}
          >
            {run.isPending ? t("pipelines.applying") : t("pipelines.apply")}
          </button>
        </>
      }
    >
      {pipeline ? (
        <p>
          {t("pipelines.applyProject", {
            name: pipeline.name ?? pipeline.path,
            count: pipeline.steps ?? 0,
            dataset: datasetName,
          })}
        </p>
      ) : (
        <>
          <FolderBrowser
            path={folder}
            mode="file"
            fileKind="pipeline"
            onNavigate={setFolder}
            onListing={(listing) => listing && setPipelineFolder(listing.path)}
            selectedFile={file?.path ?? null}
            onSelectFile={setFile}
            onActivateFile={(entry) => {
              setFile(entry);
              void submit(entry);
            }}
          />
          {file && <p className={`${forms.hint} ${forms.path}`}>{file.path}</p>}
        </>
      )}
      <p className={forms.hint}>{t("pipelines.allOrNothing")}</p>
      {run.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, run.error)}
        </p>
      )}
    </Dialog>
  );
}
