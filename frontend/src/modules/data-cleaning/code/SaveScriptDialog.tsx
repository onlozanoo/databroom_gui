import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../../api/client";
import { useSaveScript } from "../../../api/code";
import type { CodeLanguage } from "../../../api/types";
import { errorText } from "../../../i18n/errors";
import { FolderBrowser } from "../../../projects/FolderBrowser";
import buttons from "../../../ui/buttons.module.css";
import { Dialog } from "../../../ui/Dialog";
import forms from "../../../ui/forms.module.css";
import workspace from "../../../workspace/Workspace.module.css";
import { useCodeView } from "./store";

interface SaveScriptDialogProps {
  code: string;
  language: CodeLanguage;
  datasetId: string;
  defaultName: string;
  onClose: () => void;
}

/**
 * Save the code shown as a script file: in the project's scripts/ folder (listed in the Scripts section) or
 * exported to another folder. An existing file is replaced only after confirming.
 */
export function SaveScriptDialog({ code, language, datasetId, defaultName, onClose }: SaveScriptDialogProps) {
  const { t } = useTranslation();
  const save = useSaveScript();
  const { scriptFolder, setScriptFolder } = useCodeView();
  const [name, setName] = useState(defaultName);
  const [target, setTarget] = useState<"project" | "folder">("project");
  const [folder, setFolder] = useState<string | null>(scriptFolder);
  const [listed, setListed] = useState<string | null>(null);
  const [replace, setReplace] = useState<string | null>(null);
  const [written, setWritten] = useState<string | null>(null);

  const reset = () => {
    setReplace(null);
    save.reset();
  };

  const submit = async () => {
    const clean = name.trim();
    if (!clean || save.isPending) return;
    try {
      const state = await save.mutateAsync({
        name: clean,
        language: language.id,
        code,
        dataset_id: datasetId,
        ...(target === "folder" && listed ? { folder: listed } : {}),
        ...(replace ? { overwrite: true } : {}),
      });
      setWritten(state.written);
    } catch (error) {
      if (error instanceof ApiError && error.code === "file_exists") setReplace(error.path ?? clean);
    }
  };

  if (written) {
    return (
      <Dialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t("code.saveTitle")}
        footer={
          <button type="button" className={buttons.primary} onClick={onClose}>
            {t("common.close")}
          </button>
        }
      >
        <p role="status">{t("code.saved")}</p>
        <p className={`${forms.hint} ${forms.path}`}>{written}</p>
      </Dialog>
    );
  }

  const exists = replace !== null;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("code.saveTitle")}
      description={t("code.saveIntro", { language: language.label })}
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
            {exists ? t("code.replace") : t("code.save")}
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
          <p className={forms.hint}>{t("code.nameHint", { extension: language.extension })}</p>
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
            <span>{t("code.inProject")}</span>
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
            setListed(listing.path);
            setScriptFolder(listing.path);
          }}
        />
      )}

      {exists && (
        <p role="alert" className={workspace.warning}>
          {t("code.exists", { path: replace })}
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
