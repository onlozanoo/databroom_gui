import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useImportDataset, useRemoveDataset } from "../api/datasets";
import type { DataFileEntry } from "../api/types";
import { errorText } from "../i18n/errors";
import { FolderBrowser } from "../projects/FolderBrowser";
import { ExportDataDialog } from "./ExportDataDialog";
import { ApplyPipelineDialog, SavePipelineDialog } from "./PipelineDialogs";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { useWorkspaceDialogs } from "./store";
import styles from "./Workspace.module.css";

const SEPARATORS = [
  { value: ",", key: "import.sepComma" },
  { value: ";", key: "import.sepSemicolon" },
  { value: "\t", key: "import.sepTab" },
  { value: "|", key: "import.sepPipe" },
] as const;

function stem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/** Workspace dialogs (import, remove, pipelines, export), rendered once by the shell. */
export function WorkspaceDialogs() {
  const { dialog, show } = useWorkspaceDialogs();
  const close = () => show(null);
  if (dialog?.kind === "import") return <ImportDialog onClose={close} />;
  if (dialog?.kind === "remove") return <RemoveDialog datasetId={dialog.datasetId} name={dialog.name} onClose={close} />;
  if (dialog?.kind === "savePipeline") return <SavePipelineDialog datasetId={dialog.datasetId} onClose={close} />;
  if (dialog?.kind === "applyPipeline") {
    return <ApplyPipelineDialog datasetId={dialog.datasetId} pipeline={dialog.pipeline} onClose={close} />;
  }
  if (dialog?.kind === "exportData") return <ExportDataDialog datasetId={dialog.datasetId} at={dialog.at} onClose={close} />;
  return null;
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { importFolder, setImportFolder } = useWorkspaceDialogs();
  const importDataset = useImportDataset();
  const [folder, setFolder] = useState<string | null>(importFolder);
  const [file, setFile] = useState<DataFileEntry | null>(null);
  const [name, setName] = useState("");
  const [copy, setCopy] = useState(false);
  const [sep, setSep] = useState("");
  const [sheet, setSheet] = useState("");

  const choose = (entry: DataFileEntry | null) => {
    setFile(entry);
    setSep("");
    setSheet("");
  };

  const submit = async (target: DataFileEntry | null = file) => {
    if (!target || importDataset.isPending) return;
    try {
      await importDataset.mutateAsync({
        path: target.path,
        copy,
        name: name.trim() || stem(target.name),
        ...(target.file_type === "csv" && sep ? { sep } : {}),
        ...(target.file_type === "excel" && sheet.trim() ? { sheet: sheet.trim() } : {}),
      });
      onClose();
    } catch {
      // shown below from importDataset.error
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("import.title")}
      description={t("import.intro")}
      width={760}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!file || importDataset.isPending}
            onClick={() => void submit()}
          >
            {importDataset.isPending ? t("import.importing") : t("import.action")}
          </button>
        </>
      }
    >
      <FolderBrowser
        path={folder}
        mode="file"
        onNavigate={setFolder}
        onListing={(listing) => setImportFolder(listing.path)}
        selectedFile={file?.path ?? null}
        onSelectFile={choose}
        onActivateFile={(entry) => {
          choose(entry);
          void submit(entry);
        }}
      />

      <div className={styles.options}>
        <div className={forms.field}>
          <label className={forms.label} htmlFor="import-name">
            {t("import.name")}
          </label>
          <input
            id="import-name"
            className={forms.input}
            value={name}
            placeholder={file ? stem(file.name) : ""}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        {file?.file_type === "csv" && (
          <div className={forms.field}>
            <label className={forms.label} htmlFor="import-sep">
              {t("import.separator")}
            </label>
            <select id="import-sep" className={forms.input} value={sep} onChange={(event) => setSep(event.target.value)}>
              <option value="">{t("import.sepDefault")}</option>
              {SEPARATORS.map((option) => (
                <option key={option.key} value={option.value}>
                  {t(option.key)}
                </option>
              ))}
            </select>
            <p className={forms.hint}>{t("import.sepHint")}</p>
          </div>
        )}

        {file?.file_type === "excel" && (
          <div className={forms.field}>
            <label className={forms.label} htmlFor="import-sheet">
              {t("import.sheet")}
            </label>
            <input
              id="import-sheet"
              className={forms.input}
              value={sheet}
              placeholder={t("import.sheetPlaceholder")}
              onChange={(event) => setSheet(event.target.value)}
            />
          </div>
        )}
      </div>

      <label className={styles.check}>
        <input type="checkbox" checked={copy} onChange={(event) => setCopy(event.target.checked)} />
        <span>
          {t("import.copy")}
          <span className={forms.hint}> {t(copy ? "import.copyHint" : "import.linkHint")}</span>
        </span>
      </label>

      {file && <p className={`${forms.hint} ${forms.path}`}>{file.path}</p>}
      {importDataset.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, importDataset.error)}
        </p>
      )}
    </Dialog>
  );
}

function RemoveDialog({ datasetId, name, onClose }: { datasetId: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const removeDataset = useRemoveDataset();
  const submit = async () => {
    try {
      await removeDataset.remove(datasetId);
      onClose();
    } catch {
      // shown below
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("datasets.removeTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={buttons.danger} disabled={removeDataset.isPending} onClick={() => void submit()}>
            {t("datasets.remove")}
          </button>
        </>
      }
    >
      <p>{t("datasets.removeBody", { name })}</p>
      {removeDataset.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, removeDataset.error)}
        </p>
      )}
    </Dialog>
  );
}
