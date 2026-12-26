import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import { formatSize } from "../ui/format";
import forms from "../ui/forms.module.css";
import styles from "./Bundles.module.css";
import { FooterError } from "./bundleParts";
import { FolderBrowser } from "./FolderBrowser";

export interface Target {
  folder: string;
  name: string;
  overwrite: boolean;
}

interface Written {
  written: string;
  bytes: number;
}

/**
 * Write something to a file, in three parts: what goes in it (``children``), its name and its folder. A file that is
 * already there is replaced only after saying so, and another name, folder or type asks again.
 */
export function ExportFileDialog<R extends Written>({ title, help, description, name: initial, suffix, ready, write, done, children, onClose }: {
  title: string;
  /** As in ``Dialog``. */
  help?: ReactNode;
  description?: ReactNode;
  name: string;
  /** What the server ends the name with. */
  suffix: string;
  ready: boolean;
  write: (target: Target) => Promise<R>;
  /** What is said of what was written, besides where. */
  done: (result: R) => ReactNode;
  children?: ReactNode;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState(initial);
  const [folder, setFolder] = useState<string | null>(null);
  const [listed, setListed] = useState<string | null>(null);
  const [existing, setExisting] = useState<string | null>(null);
  const [result, setResult] = useState<R | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const target = JSON.stringify([listed, name.trim(), suffix]);
  const replace = existing === target;
  const submit = async () => {
    if (!ready || !listed || !name.trim() || pending) return;
    setPending(true);
    setError(null);
    try {
      setResult(await write({ folder: listed, name: name.trim(), overwrite: replace }));
    } catch (failure) {
      if (failure instanceof ApiError && ["file_exists", "workflow_file_exists"].includes(failure.code)) setExisting(target);
      else setError(failure);
    } finally {
      setPending(false);
    }
  };

  if (result) {
    return (
      <Dialog
        open
        width={600}
        onOpenChange={(open) => !open && onClose()}
        title={title}
        help={help}
        footer={<button type="button" className={buttons.primary} onClick={onClose}>{t("common.close")}</button>}
      >
        <p role="status">{t("bundles.written", { size: formatSize(result.bytes, i18n.language) })}</p>
        <p className={`${styles.note} ${forms.path}`}>{result.written}</p>
        {done(result)}
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      help={help}
      description={description}
      width={760}
      footer={
        <>
          <FooterError error={error} text={replace ? t("errors.file_exists") : undefined} />
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button
            type="button"
            className={replace ? buttons.danger : buttons.primary}
            disabled={!ready || !listed || !name.trim() || pending}
            onClick={() => void submit()}
          >
            {t(pending ? "bundles.writing" : replace ? "bundles.replace" : "bundles.export")}
          </button>
        </>
      }
    >
      {children}
      <label className={forms.field}>
        <span className={forms.label}>{t("bundles.fileName")}</span>
        <span className={forms.row}>
          <input className={`${forms.input} ${forms.grow}`} value={name} onChange={(event) => setName(event.target.value)} />
          <span aria-hidden="true">{suffix}</span>
        </span>
      </label>
      <FolderBrowser
        path={folder}
        mode="folder"
        onNavigate={setFolder}
        onListing={(listing) => setListed(listing?.path ?? null)}
      />
    </Dialog>
  );
}
