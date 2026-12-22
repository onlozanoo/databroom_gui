import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import {
  outdatedSteps, useCopyOperation, useImportFunction, useOwnOperations, useRemoveOperation, useUpdateSteps,
  type OutdatedStep,
} from "../api/custom";
import { useProject } from "../api/projects";
import type { DataFileEntry, OwnKind, OwnScope } from "../api/types";
import { RunningFunctions } from "../code/RunningFunctions";
import { errorText } from "../i18n/errors";
import formStyles from "../operations/OperationForm.module.css";
import { useStepTitle } from "../operations/titles";
import { FolderBrowser } from "../projects/FolderBrowser";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { useWorkspaceDialogs, type OwnAction } from "./store";
import styles from "./Workspace.module.css";

/** Copy a file with a function (its code is reviewed before it runs) or a macro to the project or to the library. */
export function ImportFunctionDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { functionFolder, setFunctionFolder } = useWorkspaceDialogs();
  const run = useImportFunction();
  const [folder, setFolder] = useState<string | null>(functionFolder);
  const [file, setFile] = useState<DataFileEntry | null>(null);
  const [scope, setScope] = useState<OwnScope>("project");
  const exists = run.error instanceof ApiError && run.error.code === "file_exists";

  const submit = async (chosen: DataFileEntry | null = file) => {
    if (run.isPending || !chosen) return;
    try {
      await run.mutateAsync({ path: chosen.path, scope, ...(exists ? { overwrite: true } : {}) });
      onClose();
    } catch {
      // shown below
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("own.importTitle")}
      description={t("own.importIntro")}
      width={760}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={exists ? buttons.danger : buttons.primary}
            disabled={run.isPending || !file}
            onClick={() => void submit()}
          >
            {t(exists ? "code.replace" : "own.importSubmit")}
          </button>
        </>
      }
    >
      <FolderBrowser
        path={folder}
        mode="file"
        fileKind="function"
        onNavigate={(path) => {
          setFolder(path);
          run.reset();
        }}
        onListing={(listing) => listing && setFunctionFolder(listing.path)}
        selectedFile={file?.path ?? null}
        onSelectFile={(entry) => {
          setFile(entry);
          run.reset();
        }}
        onActivateFile={(entry) => {
          setFile(entry);
          void submit(entry);
        }}
      />
      {file && <p className={`${forms.hint} ${forms.path}`}>{file.path}</p>}
      <fieldset className={styles.choice}>
        <legend className={forms.label}>{t("code.where")}</legend>
        {(["project", "library"] as const).map((item) => (
          <label key={item} className={styles.check}>
            <input
              type="radio"
              name="own-scope"
              checked={scope === item}
              onChange={() => {
                setScope(item);
                run.reset();
              }}
            />
            <span>{t(`own.where_${item}`)}</span>
          </label>
        ))}
      </fieldset>
      {run.isError && (
        <p role="alert" className={exists ? styles.warning : forms.error}>
          {exists ? t(`own.exists_${scope}`, { name: file?.name }) : errorText(t, run.error)}
        </p>
      )}
    </Dialog>
  );
}

/**
 * The steps that use an earlier version of an operation of the project: the user chooses which ones take the current
 * one. A dataset where an updated step fails does not change.
 */
export function UpdateStepsDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const project = useProject();
  const own = useOwnOperations();
  const stepTitle = useStepTitle();
  const run = useUpdateSteps();
  // the list stays as it was when the dialog was opened: updated steps are no longer outdated
  const [steps] = useState<OutdatedStep[]>(() => outdatedSteps(project.data, own.data, name));
  const [left, setLeft] = useState<string[]>([]);
  const chosen = steps.filter((item) => !left.includes(item.step.id));
  const title = own.data?.project.find((item) => item.name === name)?.title ?? name;
  const failed = run.data?.failed ?? [];

  const submit = async () => {
    try {
      const state = await run.update({ name, steps: chosen });
      if (state.failed.length === 0) onClose();
    } catch {
      // shown below
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("own.updateTitle", { title })}
      description={t("own.updateBody")}
      footer={
        failed.length ? (
          <button type="button" className={buttons.primary} onClick={onClose}>
            {t("common.close")}
          </button>
        ) : (
          <>
            <span className={formStyles.footerStatus}>
              <RunningFunctions />
            </span>
            <button type="button" className={buttons.button} onClick={onClose}>
              {t("own.updateNo")}
            </button>
            <button
              type="button"
              className={buttons.primary}
              disabled={run.isPending || chosen.length === 0}
              onClick={() => void submit()}
            >
              {run.isPending ? t("own.updating") : t("own.updateYes", { count: chosen.length })}
            </button>
          </>
        )
      }
    >
      {failed.length === 0 ? (
        <>
          <fieldset className={styles.choice}>
            <legend className={forms.label}>{t("own.updateLegend", { count: steps.length })}</legend>
            {steps.map(({ dataset, step, position }) => (
              <label key={step.id} className={styles.check}>
                <input
                  type="checkbox"
                  checked={!left.includes(step.id)}
                  disabled={run.isPending}
                  onChange={(event) =>
                    setLeft(event.target.checked ? left.filter((id) => id !== step.id) : [...left, step.id])
                  }
                />
                <span>{t("own.stepOf", { dataset: dataset.name, n: position, title: stepTitle(step) })}</span>
              </label>
            ))}
          </fieldset>
          <p className={forms.hint}>{t("own.updateHint")}</p>
        </>
      ) : (
        <div role="alert">
          <p>{t("own.someNotUpdated", { count: failed.length })}</p>
          <ul>
            {failed.map((item) => (
              <li key={item.dataset_id}>
                <strong>{item.name}</strong>: {errorText(t, new ApiError(item.message, 422, item.code, null, item.details))}
              </li>
            ))}
          </ul>
        </div>
      )}
      {run.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, run.error)}
        </p>
      )}
    </Dialog>
  );
}

/** Asked before code that cannot be recovered from the app is replaced or deleted. */
export function OwnConfirmDialog({ action, type, name, onClose }: {
  action: OwnAction; type: OwnKind; name: string; onClose: () => void;
}) {
  const { t } = useTranslation();
  const project = useProject();
  const own = useOwnOperations();
  const copy = useCopyOperation();
  const remove = useRemoveOperation();
  const show = useWorkspaceDialogs((state) => state.show);
  const title = own.data?.library.find((item) => item.name === name && item.type === type)?.title ?? name;
  const submit = async () => {
    try {
      if (action === "deleteFromLibrary") await remove.mutateAsync({ name, type, scope: "library" });
      else {
        const to = action === "replaceInLibrary" ? "library" : "project";
        const lists = await copy.mutateAsync({ name, type, to, overwrite: true });
        if (to === "project" && outdatedSteps(project.data, lists, name).length) {
          show({ kind: "updateSteps", name });
          return;
        }
      }
      onClose();
    } catch {
      // shown below
    }
  };
  const error = copy.error ?? remove.error;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(`own.${action}Title`, { title })}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.danger}
            disabled={copy.isPending || remove.isPending}
            onClick={() => void submit()}
          >
            {t(action === "deleteFromLibrary" ? "own.delete" : "code.replace")}
          </button>
        </>
      }
    >
      <p>{t(`own.${action}Body`)}</p>
      {error && (
        <p role="alert" className={forms.error}>
          {errorText(t, error)}
        </p>
      )}
    </Dialog>
  );
}
