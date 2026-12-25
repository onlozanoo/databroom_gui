import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { BundleInfo, CarriedFile, ComingFunction, Required } from "../api/bundles";
import type { DataFileEntry } from "../api/types";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import { formatMoment, formatSize } from "../ui/format";
import forms from "../ui/forms.module.css";
import styles from "./Bundles.module.css";
import { FolderBrowser } from "./FolderBrowser";

export const PICKLE = "pickle";

export function Failure({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return error ? <p role="alert" className={forms.error}>{errorText(t, error)}</p> : null;
}

/** The same beside the buttons of a dialog, where it is seen however long the dialog is. */
export function FooterError({ error, text }: { error?: unknown; text?: string }) {
  const { t } = useTranslation();
  const said = text ?? (error ? errorText(t, error) : null);
  return said ? <p role="alert" className={styles.said}>{said}</p> : null;
}

/** Something that goes only when it is ticked. */
export function Option({ checked, disabled = false, onChange, hint, children }: {
  checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; hint?: ReactNode; children: ReactNode;
}) {
  return (
    <label className={styles.option}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>
        {children}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

/** The files of a kind that can go with something, with what they take. */
export function FilesOption({ files, checked, onChange, label, hint }: {
  files: CarriedFile[]; checked: boolean; onChange: (checked: boolean) => void; label: string; hint: string;
}) {
  const { t, i18n } = useTranslation();
  if (!files.length) return null;
  const going = files.filter((file) => file.refused === null);
  const total = going.reduce((sum, file) => sum + (file.bytes ?? 0), 0);
  const size = going.length ? t("bundles.filesOf", { count: going.length, size: formatSize(total, i18n.language) }) : t("bundles.noFiles");
  return (
    <>
      <Option checked={checked && going.length > 0} disabled={!going.length} onChange={onChange} hint={hint}>
        {`${label} (${size})`}
      </Option>
      <details className={styles.files} open={going.length < files.length || undefined}>
        <summary>{t("bundles.seeFiles", { count: files.length })}</summary>
        <ul className={styles.list}>
          {files.map((file, index) => (
            <li key={index} title={file.path}>
              {file.name === file.file ? file.file : `${file.name}: ${file.file}`}
              {file.refused ? ` – ${t(`bundles.refused_${file.refused}`)}` : ` (${formatSize(file.bytes ?? 0, i18n.language)})`}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

/** What a file that was written needs and does not have. */
export function RequiredList({ items }: { items: Required[] }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <>
      <p className={styles.heading}>{t("bundles.requires")}</p>
      <ul className={styles.list}>
        {items.map((item, index) => (
          <li key={index}>{t(`bundles.requires_${item.kind}`, { name: item.name })}</li>
        ))}
      </ul>
    </>
  );
}

/** Who made a bundle and when: only what it says. */
export function About({ info, what }: { info: BundleInfo; what: string }) {
  const { t, i18n } = useTranslation();
  const app = info.written_by.databroom_gui ?? info.written_by.databroom;
  return (
    <p className={styles.note}>
      {[
        what, formatSize(info.bytes, i18n.language),
        info.created_at && t("bundles.madeOn", { when: formatMoment(info.created_at, i18n.language) }),
        app && t("bundles.madeWith", { version: app }),
      ].filter(Boolean).join(" · ")}
    </p>
  );
}

/** The code of users that comes: it never runs before it is reviewed here. */
export function CodeNote({ functions }: { functions: ComingFunction[] }) {
  const { t } = useTranslation();
  const names = (items: ComingFunction[]) => [...new Set(items.map((item) => item.name))].join(", ");
  const others = functions.filter((item) => !item.trusted);
  if (!functions.length) return null;
  return others.length
    ? <p className={styles.warning}>{t("bundles.code", { names: names(others) })}</p>
    : <p className={styles.note}>{t("bundles.codeTrusted", { names: names(functions) })}</p>;
}

/** The packages it was used with, when there are others here. */
export function PackagesNote({ info }: { info: BundleInfo }) {
  const { t } = useTranslation();
  const { packages } = info;
  if (!packages.length) return null;
  const absent = packages.filter((item) => item.installed === null);
  return (
    <>
      {absent.length > 0 && (
        <p className={styles.warning}>{t("bundles.notInstalled", { names: absent.map((item) => item.name).join(", ") })}</p>
      )}
      <details className={styles.group}>
        <summary>{t("bundles.packages")}</summary>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t("bundles.package")}</th>
              <th scope="col">{t("bundles.theirs")}</th>
              <th scope="col">{t("bundles.here")}</th>
            </tr>
          </thead>
          <tbody>
            {[...(info.python ? [{ name: "Python", version: info.python, installed: undefined }] : []), ...packages].map((item) => (
              <tr key={item.name}>
                <th scope="row">{item.name}</th>
                <td>{item.version ?? "–"}</td>
                <td>{item.installed === undefined ? "–" : item.installed ?? t("bundles.absent")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

/** The button that asks for the file of something, which has its name for who does not see where it is. */
export function ChooseFileButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" className={buttons.button} onClick={onClick}>
      {t("bundles.chooseFile")}{" "}
      <span className="visually-hidden">{name}</span>
    </button>
  );
}

/** Choose the data file to read in the place of one that is not there. ``beside``: the data files of its folder. */
export function ChooseFileDialog({ title, description, action, pending = false, error, onChoose, onCancel }: {
  title: string; description?: ReactNode; action: string; pending?: boolean; error?: unknown;
  onChoose: (file: DataFileEntry, beside: DataFileEntry[]) => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [path, setPath] = useState<string | null>(null);
  const [beside, setBeside] = useState<DataFileEntry[]>([]);
  const [file, setFile] = useState<DataFileEntry | null>(null);
  const pickled = file?.file_type === PICKLE;
  const choose = (chosen: DataFileEntry | null) => {
    if (chosen && chosen.file_type !== PICKLE && !pending) onChoose(chosen, beside);
  };
  return (
    <Dialog
      open
      width={760}
      onOpenChange={(open) => !open && onCancel()}
      title={title}
      description={description}
      footer={
        <>
          <FooterError error={error} text={pickled ? t("bundles.pickle") : undefined} />
          <button type="button" className={buttons.button} onClick={onCancel}>{t("common.cancel")}</button>
          <button type="button" className={buttons.primary} disabled={!file || pickled || pending} onClick={() => choose(file)}>
            {action}
          </button>
        </>
      }
    >
      <FolderBrowser
        path={path}
        mode="file"
        onNavigate={setPath}
        onListing={(listing) => setBeside(listing?.files ?? [])}
        selectedFile={file?.path ?? null}
        onSelectFile={setFile}
        onActivateFile={(entry) => {
          setFile(entry);
          choose(entry);
        }}
      />
    </Dialog>
  );
}
