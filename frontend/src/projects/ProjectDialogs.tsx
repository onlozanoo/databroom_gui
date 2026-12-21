import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  useCreateProject,
  useFolders,
  useOpenProject,
  useProject,
  useRenameProject,
  useSaveProject,
  useSaveProjectAs,
} from "../api/projects";
import type { FolderEntry, FolderListing } from "../api/types";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { unsavedScripts, useCodeWorkspace } from "../code/store";
import { recoveryDialog, useProjectActions, useProjectDialogs, type Proceed } from "./actions";
import { FolderBrowser } from "./FolderBrowser";
import { ModulePickerDialog } from "./ModulePickerDialog";
import { DiscardRecoveryDialog, RecoverDialog } from "./RecoveryDialogs";

function joinPath(parent: string, name: string): string {
  const separator = parent.includes("\\") ? "\\" : "/";
  return parent.endsWith(separator) ? parent + name : parent + separator + name;
}

/** Renders whichever project dialog is active (one at a time). */
export function ProjectDialogs() {
  const { dialog, show, error, setError } = useProjectDialogs();
  const { t } = useTranslation();
  const close = () => show(null);

  return (
    <>
      {dialog?.kind === "new" && <NameAndLocationDialog mode="new" discard={dialog.discard} onClose={close} />}
      {dialog?.kind === "saveAs" && <NameAndLocationDialog mode="saveAs" discard={false} onClose={close} />}
      {dialog?.kind === "open" && <OpenProjectDialog discard={dialog.discard} onClose={close} />}
      {dialog?.kind === "rename" && <RenameDialog onClose={close} />}
      {dialog?.kind === "unsaved" && <UnsavedDialog proceed={dialog.proceed} onClose={close} />}
      {dialog?.kind === "recover" && <RecoverDialog question={dialog.question} onClose={close} />}
      {dialog?.kind === "discardRecovery" && <DiscardRecoveryDialog item={dialog.item} onClose={close} />}
      {dialog?.kind === "modules" && <ModulePickerDialog onClose={close} />}
      {error != null && dialog === null && (
        <Dialog
          open
          onOpenChange={() => setError(null)}
          title={t("common.error")}
          footer={
            <button type="button" className={buttons.primary} onClick={() => setError(null)}>
              {t("common.close")}
            </button>
          }
        >
          <p role="alert">{errorText(t, error)}</p>
        </Dialog>
      )}
    </>
  );
}

function NameAndLocationDialog({ mode, discard, onClose }: { mode: "new" | "saveAs"; discard: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { enter } = useProjectActions();
  const defaults = useFolders(null);
  const createProject = useCreateProject();
  const saveAs = useSaveProjectAs();
  const mutation = mode === "new" ? createProject : saveAs;
  const [name, setName] = useState("");
  const [location, setLocation] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const parent = location ?? defaults.data?.default_projects_dir ?? "";

  const submit = async () => {
    try {
      const state =
        mode === "new"
          ? await createProject.mutateAsync({ parent, name, discard })
          : await saveAs.mutateAsync({ parent, name });
      onClose();
      if (mode === "new") enter(state);
    } catch {
      // shown below from mutation.error
    }
  };

  if (choosing) {
    return (
      <ChooseFolderDialog
        initial={parent || null}
        onCancel={() => setChoosing(false)}
        onChoose={(folder) => {
          setLocation(folder);
          setChoosing(false);
        }}
      />
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(mode === "new" ? "dialogs.newProjectTitle" : "dialogs.saveAsTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            form="project-form"
            className={buttons.primary}
            disabled={!name.trim() || !parent || mutation.isPending}
          >
            {t(mode === "new" ? "dialogs.create" : "dialogs.saveAs")}
          </button>
        </>
      }
    >
      <form
        id="project-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {mutation.isError && (
          <p role="alert" className={forms.error}>
            {errorText(t, mutation.error)}
          </p>
        )}
        <div className={forms.field}>
          <label className={forms.label} htmlFor="project-name">
            {t("dialogs.projectName")}
          </label>
          <input
            id="project-name"
            className={forms.input}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            autoFocus
          />
        </div>
        <div className={forms.field}>
          <span className={forms.label} id="project-location-label">
            {t("dialogs.location")}
          </span>
          <div className={forms.row}>
            <span className={`${forms.path} ${forms.grow}`} aria-labelledby="project-location-label">
              {parent || t("common.loading")}
            </span>
            <button type="button" className={buttons.button} onClick={() => setChoosing(true)}>
              {t("dialogs.change")}
            </button>
          </div>
        </div>
        {name.trim() && parent && (
          <p className={forms.hint}>
            {t("dialogs.willBeCreated")} <span className={forms.path}>{joinPath(parent, name.trim())}</span>
          </p>
        )}
      </form>
    </Dialog>
  );
}

function ChooseFolderDialog({
  initial,
  onCancel,
  onChoose,
}: {
  initial: string | null;
  onCancel: () => void;
  onChoose: (path: string) => void;
}) {
  const { t } = useTranslation();
  const [path, setPath] = useState<string | null>(initial);
  const [listing, setListing] = useState<FolderListing | null>(null);
  return (
    <Dialog
      open
      width={720}
      onOpenChange={(open) => !open && onCancel()}
      title={t("dialogs.chooseFolderTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!listing}
            onClick={() => listing && onChoose(listing.path)}
          >
            {t("dialogs.chooseFolder")}
          </button>
        </>
      }
    >
      <FolderBrowser path={path} onNavigate={setPath} mode="folder" onListing={setListing} />
    </Dialog>
  );
}

function OpenProjectDialog({ discard, onClose }: { discard: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { enter } = useProjectActions();
  const show = useProjectDialogs((state) => state.show);
  const open = useOpenProject();
  const [path, setPath] = useState<string | null>(null);
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [selected, setSelected] = useState<FolderEntry | null>(null);
  const target = selected?.path ?? (listing?.is_project ? listing.path : null);

  const openPath = async (projectPath: string) => {
    try {
      const state = await open.mutateAsync({ path: projectPath, discard });
      onClose();
      enter(state);
    } catch (error) {
      const ask = recoveryDialog(error, projectPath, discard);
      if (ask) show(ask); // any other error is shown below from open.error
    }
  };

  return (
    <Dialog
      open
      width={720}
      onOpenChange={(isOpen) => !isOpen && onClose()}
      title={t("dialogs.openTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!target || open.isPending}
            onClick={() => target && void openPath(target)}
          >
            {t("dialogs.openAction")}
          </button>
        </>
      }
    >
      {open.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, open.error)}
        </p>
      )}
      <FolderBrowser
        path={path}
        onNavigate={setPath}
        mode="project"
        selected={selected?.path ?? null}
        onSelect={setSelected}
        onActivate={(entry) => void openPath(entry.path)}
        onListing={setListing}
      />
      {!target && <p className={forms.hint}>{t("folders.selectProject")}</p>}
    </Dialog>
  );
}

function RenameDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const project = useProject();
  const rename = useRenameProject();
  const [name, setName] = useState(project.data?.summary.name ?? "");

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("dialogs.renameTitle")}
      description={t("dialogs.renameHint")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" form="rename-form" className={buttons.primary} disabled={!name.trim() || rename.isPending}>
            {t("dialogs.rename")}
          </button>
        </>
      }
    >
      <form
        id="rename-form"
        onSubmit={async (event) => {
          event.preventDefault();
          try {
            await rename.mutateAsync({ name });
            onClose();
          } catch {
            // shown below
          }
        }}
      >
        {rename.isError && (
          <p role="alert" className={forms.error}>
            {errorText(t, rename.error)}
          </p>
        )}
        <div className={forms.field}>
          <label className={forms.label} htmlFor="rename-name">
            {t("dialogs.projectName")}
          </label>
          <input
            id="rename-name"
            className={forms.input}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            autoFocus
          />
        </div>
      </form>
    </Dialog>
  );
}

function UnsavedDialog({ proceed, onClose }: { proceed: Proceed; onClose: () => void }) {
  const { t } = useTranslation();
  const project = useProject();
  const save = useSaveProject();
  const temporary = project.data?.temporary ?? false;
  const dirty = project.data?.dirty ?? false;
  const scripts = unsavedScripts({ scripts: useCodeWorkspace((state) => state.scripts) });

  const run = async (discard: boolean) => {
    onClose();
    await proceed(discard);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("dialogs.unsavedTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={buttons.danger} onClick={() => void run(true)}>
            {t("dialogs.discard")}
          </button>
          {!temporary && dirty && (
            <button
              type="button"
              className={buttons.primary}
              disabled={save.isPending}
              onClick={async () => {
                try {
                  await save.mutateAsync();
                  await run(false);
                } catch {
                  // shown below
                }
              }}
            >
              {t("dialogs.saveAndContinue")}
            </button>
          )}
        </>
      }
    >
      {save.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, save.error)}
        </p>
      )}
      {dirty && (
        <p>
          {temporary
            ? t("dialogs.unsavedQuickBody")
            : t("dialogs.unsavedBody", { name: project.data?.summary.name ?? "" })}
        </p>
      )}
      {scripts.length > 0 && <p>{t("dialogs.unsavedScripts", { count: scripts.length, names: scripts.join(", ") })}</p>}
    </Dialog>
  );
}
