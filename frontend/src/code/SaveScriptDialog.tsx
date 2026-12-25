import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import { useExportNotebook, useSaveScript } from "../api/code";
import { useExportWorkflowNotebook, type CodePart, type CodeSource } from "../api/workflowCode";
import type { CodeLanguage } from "../api/types";
import { errorText } from "../i18n/errors";
import { FolderBrowser } from "../projects/FolderBrowser";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import workspace from "../workspace/Workspace.module.css";
import { useCodeWorkspace } from "./store";

interface FileTarget {
  name: string;
  /** Another folder; omitted = the project's scripts/ folder. */
  folder?: string;
  overwrite?: boolean;
}

interface CodeFileDialogProps {
  title: string;
  description: string;
  defaultName: string;
  /** Extension added to the name (shown in the hint). */
  extension: string;
  /** Label of the "project's scripts/ folder" choice. */
  inProject: string;
  /** Status shown above the path written. */
  savedText: string;
  submitText: string;
  pending: boolean;
  error: unknown;
  /** Writes the file and returns its path. */
  write: (target: FileTarget) => Promise<string>;
  /** Forgets the last error (the name or the folder changed). */
  resetError: () => void;
  onClose: () => void;
}

/**
 * Name a code file and write it to the project's scripts/ folder or to another folder. An existing file is
 * replaced only after confirming; the path written is shown at the end.
 */
function CodeFileDialog({
  title,
  description,
  defaultName,
  extension,
  inProject,
  savedText,
  submitText,
  pending,
  error,
  write,
  resetError,
  onClose,
}: CodeFileDialogProps) {
  const { t } = useTranslation();
  const { scriptFolder, setScriptFolder } = useCodeWorkspace();
  const [name, setName] = useState(defaultName);
  const [target, setTarget] = useState<"project" | "folder">("project");
  const [folder, setFolder] = useState<string | null>(scriptFolder);
  const [listed, setListed] = useState<string | null>(null);
  const [replace, setReplace] = useState<string | null>(null);
  const [written, setWritten] = useState<string | null>(null);

  const reset = () => {
    setReplace(null);
    resetError();
  };

  const submit = async () => {
    const clean = name.trim();
    if (!clean || pending) return;
    try {
      setWritten(
        await write({
          name: clean,
          ...(target === "folder" && listed ? { folder: listed } : {}),
          ...(replace ? { overwrite: true } : {}),
        }),
      );
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "file_exists") setReplace(failure.path ?? clean);
    }
  };

  if (written) {
    return (
      <Dialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={title}
        footer={
          <button type="button" className={buttons.primary} onClick={onClose}>
            {t("common.close")}
          </button>
        }
      >
        <p role="status">{savedText}</p>
        <p className={`${forms.hint} ${forms.path}`}>{written}</p>
      </Dialog>
    );
  }

  const exists = replace !== null;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description={description}
      width={target === "folder" ? 760 : 520}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={exists ? buttons.danger : buttons.primary}
            disabled={!name.trim() || pending || (target === "folder" && !listed)}
            onClick={() => void submit()}
          >
            {exists ? t("code.replace") : submitText}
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
          <label className={forms.label} htmlFor="script-name">
            {t("code.name")}
          </label>
          <input
            id="script-name"
            className={forms.input}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              reset();
            }}
          />
          <p className={forms.hint}>{t("code.nameHint", { extension })}</p>
        </div>
        <fieldset className={workspace.choice}>
          <legend className={forms.label}>{t("code.where")}</legend>
          <label className={workspace.check}>
            <input
              type="radio"
              name="script-target"
              checked={target === "project"}
              onChange={() => {
                setTarget("project");
                reset();
              }}
            />
            <span>{inProject}</span>
          </label>
          <label className={workspace.check}>
            <input
              type="radio"
              name="script-target"
              checked={target === "folder"}
              onChange={() => {
                setTarget("folder");
                reset();
              }}
            />
            <span>{t("code.inFolder")}</span>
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
            if (listing) setScriptFolder(listing.path);
          }}
        />
      )}

      {exists && (
        <p role="alert" className={workspace.warning}>
          {t("code.exists", { path: replace })}
        </p>
      )}
      {Boolean(error) && !exists && (
        <p role="alert" className={forms.error}>
          {errorText(t, error)}
        </p>
      )}
    </Dialog>
  );
}

interface SaveScriptDialogProps {
  code: string;
  language: CodeLanguage;
  /** The dataset it rebuilds; null: that of a workflow. */
  datasetId: string | null;
  defaultName: string;
  onClose: () => void;
}

/** Save the code shown as a script file: in the project's scripts/ folder (listed in the Scripts section) or
 *  exported to another folder. */
export function SaveScriptDialog({ code, language, datasetId, defaultName, onClose }: SaveScriptDialogProps) {
  const { t } = useTranslation();
  const save = useSaveScript();
  return (
    <CodeFileDialog
      title={t("code.saveTitle")}
      description={t("code.saveIntro", { language: language.label })}
      defaultName={defaultName}
      extension={language.extension}
      inProject={t("code.inProject")}
      savedText={t("code.saved")}
      submitText={t("code.save")}
      pending={save.isPending}
      error={save.isError ? save.error : null}
      write={async (target) =>
        (await save.mutateAsync({ ...target, language: language.id, code, dataset_id: datasetId })).written
      }
      resetError={save.reset}
      onClose={onClose}
    />
  );
}

interface ExportNotebookDialogProps {
  language: CodeLanguage;
  datasetId: string;
  /** Export the code of this project pipeline applied to the dataset's source (omitted: the dataset's code). */
  pipelineId?: string;
  /** The state whose code is exported: after ``at`` steps, null = the current state. */
  at: number | null;
  defaultName: string;
  onClose: () => void;
}

/** Export the dataset's code as a Jupyter notebook (a cell per step), made from the steps (not the editor). */
export function ExportNotebookDialog({ language, datasetId, pipelineId, at, defaultName,
                                       onClose }: ExportNotebookDialogProps) {
  const { t } = useTranslation();
  const exportNotebook = useExportNotebook();
  return (
    <CodeFileDialog
      title={t("code.notebookTitle")}
      description={t("code.notebookIntro", { language: language.label })}
      defaultName={defaultName}
      extension=".ipynb"
      inProject={t("code.notebookInProject")}
      savedText={t("code.notebookSaved")}
      submitText={t("code.export")}
      pending={exportNotebook.isPending}
      error={exportNotebook.isError ? exportNotebook.error : null}
      write={async (target) =>
        (await exportNotebook.mutateAsync({ ...target, datasetId, pipelineId, language: language.id, at })).written
      }
      resetError={exportNotebook.reset}
      onClose={onClose}
    />
  );
}

/** Export the code of a workflow, or of a part of it, as a Jupyter notebook: a cell for each step. */
export function WorkflowNotebookDialog({ language, source, part, defaultName, onClose }: {
  language: CodeLanguage; source: CodeSource; part: CodePart; defaultName: string; onClose: () => void;
}) {
  const { t } = useTranslation();
  const exportNotebook = useExportWorkflowNotebook(source);
  return (
    <CodeFileDialog
      title={t("code.notebookTitle")}
      description={t("flowCode.notebookIntro", { language: language.label })}
      defaultName={defaultName}
      extension=".ipynb"
      inProject={t("code.notebookInProject")}
      savedText={t("code.notebookSaved")}
      submitText={t("code.export")}
      pending={exportNotebook.isPending}
      error={exportNotebook.isError ? exportNotebook.error : null}
      write={async (target) => (await exportNotebook.mutateAsync({ ...target, ...part, language: language.id })).written}
      resetError={exportNotebook.reset}
      onClose={onClose}
    />
  );
}
