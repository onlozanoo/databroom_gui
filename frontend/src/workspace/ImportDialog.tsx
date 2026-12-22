import { FolderInput } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useImportDataset } from "../api/datasets";
import type { DataFileEntry, FolderListing } from "../api/types";
import { errorText } from "../i18n/errors";
import { FolderBrowser } from "../projects/FolderBrowser";
import buttons from "../ui/buttons.module.css";
import { currentOpener, Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { stem } from "./folderImport";
import styles from "./ImportDialog.module.css";
import { ImportFolderDialog } from "./ImportFolderDialog";
import { FilePreview, ReadFields, useReadForm } from "./ReadForm";
import { useWorkspaceDialogs } from "./store";
import workspace from "./Workspace.module.css";

export { parseSeparator } from "./ReadForm";

/**
 * Import a data file in two steps: choose it in the folder browser, then set how Core reads it (separator,
 * encoding, sheet) and which of its rows to work on (all of them unless the file is very large) while a preview of
 * its first rows shows the result. The rows are counted meanwhile; Import does not wait for it. Nothing is added
 * until Import. A pickle file can run code when it is opened: it is not read until the user says they trust it.
 * The folder shown can also be imported whole (ImportFolderDialog).
 */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { importFolder, setImportFolder, defaultEngine } = useWorkspaceDialogs();
  const importDataset = useImportDataset();
  const [opener] = useState(currentOpener);
  const [folder, setFolder] = useState<string | null>(importFolder);
  const [listing, setListing] = useState<FolderListing | null>(null); // the folder shown, once it is read
  const [wholeFolder, setWholeFolder] = useState<string | null>(null);
  const [file, setFile] = useState<DataFileEntry | null>(null);
  const [configuring, setConfiguring] = useState(false);
  const [name, setName] = useState("");
  const [copy, setCopy] = useState(false);
  const [trusted, setTrusted] = useState(false);
  const form = useReadForm(configuring && file ? { path: file.path } : null, file?.file_type,
    { engine: defaultEngine, sample: null }, trusted);
  const { isPickle, options, draft, request, ready, engine } = form;

  const choose = (entry: DataFileEntry | null) => {
    setFile(entry);
    form.reset();
    setTrusted(false);
    importDataset.reset();
  };

  const configure = (entry: DataFileEntry | null = file) => {
    if (!entry) return;
    setFile(entry);
    setConfiguring(true);
  };

  const submit = async () => {
    if (!file || !ready || importDataset.isPending) return;
    try {
      await importDataset.mutateAsync({ path: file.path, copy, name: name.trim() || stem(file.name), engine, ...options,
                                        // not touched: the backend opens the rows it suggested
                                        ...(draft && request ? { sample: request } : {}) });
      onClose();
    } catch {
      // shown below from importDataset.error
    }
  };

  if (wholeFolder !== null) {
    const back = () => {
      setFolder(wholeFolder);
      setWholeFolder(null);
    };
    return <ImportFolderDialog folder={wholeFolder} opener={opener} onBack={back} onClose={onClose} />;
  }

  if (!configuring) {
    return (
      <Dialog
        open
        opener={opener}
        onOpenChange={(open) => !open && onClose()}
        title={t("import.title")}
        description={t("import.intro")}
        width={760}
        footer={
          <>
            <button
              type="button"
              className={`${buttons.button} ${styles.back}`}
              disabled={!listing}
              onClick={() => listing && setWholeFolder(listing.path)}
            >
              <FolderInput size={16} aria-hidden="true" />
              {t("importFolder.open")}
            </button>
            <button type="button" className={buttons.button} onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="button" className={buttons.primary} disabled={!file} onClick={() => configure()}>
              {t("import.next")}
            </button>
          </>
        }
      >
        <FolderBrowser
          path={folder}
          mode="file"
          onNavigate={setFolder}
          onListing={(shown) => {
            setListing(shown);
            if (shown) setImportFolder(shown.path);
          }}
          selectedFile={file?.path ?? null}
          onSelectFile={choose}
          onActivateFile={(entry) => {
            if (entry.path !== file?.path) choose(entry);
            configure(entry);
          }}
        />
        {file && <p className={`${forms.hint} ${forms.path}`}>{file.path}</p>}
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("import.configureTitle", { file: file!.name })}
      description={t("import.configureIntro")}
      width={960}
      footer={
        <>
          <button type="button" className={`${buttons.button} ${styles.back}`} onClick={() => setConfiguring(false)}>
            {t("import.back")}
          </button>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!ready || importDataset.isPending}
            onClick={() => void submit()}
          >
            {importDataset.isPending ? t("import.importing") : t("import.action")}
          </button>
        </>
      }
    >
      {isPickle && (
        <div className={styles.trust}>
          <p>{t("import.pickleWarning")}</p>
          <label className={workspace.check}>
            <input
              type="checkbox"
              checked={trusted}
              disabled={importDataset.isPending}
              onChange={(event) => {
                setTrusted(event.target.checked);
                importDataset.reset();
              }}
            />
            <span>{t("import.trust")}</span>
          </label>
          <p className={forms.hint}>{t("import.pickleHint")}</p>
        </div>
      )}
      <div className={styles.layout}>
        <form
          className={styles.options}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className={forms.field}>
            <label className={forms.label} htmlFor="import-name">
              {t("import.name")}
            </label>
            <input
              id="import-name"
              className={forms.input}
              value={name}
              placeholder={stem(file!.name)}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          <ReadFields form={form} />

          {!isPickle && (
            <label className={workspace.check}>
              <input type="checkbox" checked={copy} onChange={(event) => setCopy(event.target.checked)} />
              <span>
                {t("import.copy")}
                <span className={forms.hint}> {t(copy ? "import.copyHint" : "import.linkHint")}</span>
              </span>
            </label>
          )}
        </form>

        <FilePreview form={form} onOpenAgain={() => importDataset.reset()} />
      </div>

      {importDataset.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, importDataset.error)}
        </p>
      )}
    </Dialog>
  );
}
