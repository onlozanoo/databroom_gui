import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import type { DataFileEntry, ProjectState } from "../../api/types";
import {
  exportWorkflow, useCreateWorkflow, useImportWorkflow, useRemoveWorkflow, type Workflow,
} from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import { FolderBrowser } from "../../projects/FolderBrowser";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";

/** The answer of creating or importing a workflow. */
type Added = ProjectState & { workflow: Workflow };

function Cancel({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return <button type="button" className={buttons.button} onClick={onClick}>{t("common.cancel")}</button>;
}

function Failure({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return error ? <p role="alert" className={forms.error}>{errorText(t, error)}</p> : null;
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

export function ImportWorkflowDialog({ onAdded, onClose }: { onAdded: (state: Added) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const importing = useImportWorkflow();
  const [folder, setFolder] = useState<string | null>(null);
  const [file, setFile] = useState<DataFileEntry | null>(null);
  const submit = async (chosen: DataFileEntry | null = file) => {
    if (!chosen || importing.isPending) return;
    try {
      onAdded(await importing.mutateAsync({ path: chosen.path }));
    } catch {
      // shown below
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipeline.importTitle")}
      description={t("pipeline.importIntro")}
      width={760}
      footer={
        <>
          <Cancel onClick={onClose} />
          <button type="button" className={buttons.primary} disabled={!file || importing.isPending} onClick={() => void submit()}>
            {t("pipeline.importAction")}
          </button>
        </>
      }
    >
      <FolderBrowser
        path={folder}
        mode="file"
        fileKind="workflow"
        onNavigate={setFolder}
        selectedFile={file?.path ?? null}
        onSelectFile={setFile}
        onActivateFile={(entry) => {
          setFile(entry);
          void submit(entry);
        }}
      />
      <Failure error={importing.error} />
    </Dialog>
  );
}

export function ExportWorkflowDialog({ id, name: initial, onClose }: { id: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const [folder, setFolder] = useState<string | null>(null);
  const [listed, setListed] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const [done, setDone] = useState<Awaited<ReturnType<typeof exportWorkflow>> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const reset = () => {
    setReplace(false);
    setError(null);
  };
  const submit = async () => {
    if (!listed || !name.trim() || pending) return;
    setPending(true);
    try {
      setDone(await exportWorkflow({ id, folder: listed, name: name.trim(), overwrite: replace }));
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "file_exists") setReplace(true);
      else setError(failure);
    } finally {
      setPending(false);
    }
  };
  if (done) {
    return (
      <Dialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t("pipeline.exportTitle")}
        footer={<button type="button" className={buttons.primary} onClick={onClose}>{t("common.close")}</button>}
      >
        <p role="status">{t("pipeline.exported")}</p>
        <p className={`${forms.hint} ${forms.path}`}>{done.written}</p>
        {done.pinned?.length ? <p>{t("pipeline.exportedPinned", { names: done.pinned.join(", ") })}</p> : null}
        {done.inherited?.length ? <p>{t("parameters.exported", { names: done.inherited.join(", ") })}</p> : null}
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipeline.exportTitle")}
      description={t("pipeline.exportPaths")}
      width={760}
      footer={
        <>
          <Cancel onClick={onClose} />
          <button
            type="button"
            className={replace ? buttons.danger : buttons.primary}
            disabled={!listed || !name.trim() || pending}
            onClick={() => void submit()}
          >
            {replace ? t("pipeline.replace") : t("pipeline.exportAction")}
          </button>
        </>
      }
    >
      <label className={forms.field}>
        <span className={forms.label}>{t("pipeline.fileName")}</span>
        <input
          className={forms.input}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            reset();
          }}
        />
      </label>
      <FolderBrowser
        path={folder}
        mode="folder"
        onNavigate={(path) => {
          setFolder(path);
          reset();
        }}
        onListing={(listing) => setListed(listing?.path ?? null)}
      />
      {replace && <p role="alert" className={forms.error}>{t("errors.workflow_file_exists")}</p>}
      <Failure error={error} />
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
