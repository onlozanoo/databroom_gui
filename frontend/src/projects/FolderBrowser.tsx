import { ArrowUp, FileSpreadsheet, FileText, Folder, FolderCheck, HardDrive, House, Library } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useFolders, type FileKind } from "../api/projects";
import type { DataFileEntry, FolderEntry, FolderListing } from "../api/types";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { formatSize } from "../ui/format";
import forms from "../ui/forms.module.css";
import styles from "./FolderBrowser.module.css";

const SHORTCUTS = {
  home: { key: "folders.shortcutHome", icon: House },
  documents: { key: "folders.shortcutDocuments", icon: FileText },
  projects: { key: "folders.shortcutProjects", icon: Library },
} as const;

const LIST_TEXT = {
  data: "folders.listFiles", pipeline: "folders.listPipelines", function: "folders.listFunctions",
  workflow: "folders.listWorkflows", bundle: "folders.listBundles",
};
const EMPTY_TEXT = {
  data: "folders.emptyFiles", pipeline: "folders.emptyPipelines", function: "folders.emptyFunctions",
  workflow: "folders.emptyWorkflows", bundle: "folders.emptyBundles",
};

interface FolderBrowserProps {
  /** Folder shown; null = the server default (projects folder or home). */
  path: string | null;
  onNavigate: (path: string) => void;
  /**
   * "project": project folders are selectable; "folder": every click navigates;
   * "file": importable data files are listed and selectable.
   */
  mode: "project" | "folder" | "file";
  selected?: string | null;
  onSelect?: (entry: FolderEntry | null) => void;
  /** Double click / Enter on a project folder. */
  onActivate?: (entry: FolderEntry) => void;
  /** The folder shown; null while another one is read, or when it cannot be: nothing may go to the one before. */
  onListing?: (listing: FolderListing | null) => void;
  /** "file" mode: path of the selected file, selection and double click / Enter. */
  selectedFile?: string | null;
  onSelectFile?: (file: DataFileEntry | null) => void;
  onActivateFile?: (file: DataFileEntry) => void;
  /** "file" mode: which files are listed; data files if it is not said. */
  fileKind?: FileKind;
}

export function FolderBrowser({
  path,
  onNavigate,
  mode,
  selected,
  onSelect,
  onActivate,
  onListing,
  selectedFile,
  onSelectFile,
  onActivateFile,
  fileKind = "data",
}: FolderBrowserProps) {
  const { t, i18n } = useTranslation();
  const folders = useFolders(path, mode === "file", fileKind);
  const listing = folders.data;
  const [typed, setTyped] = useState(path ?? "");
  // a path the user is typing: a listing that arrives meanwhile (a slow folder) does not replace it
  const editing = useRef(false);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (listing && !editing.current) setTyped(listing.path);
    onListing?.(listing ?? null);
  }, [listing]);

  // the folder's path appears while the user is in the box: selected, so what they write or paste replaces it
  useLayoutEffect(() => {
    if (!editing.current && document.activeElement === box.current) box.current?.select();
  }, [typed]);

  const go = (target: string) => {
    editing.current = false;
    onSelect?.(null);
    onSelectFile?.(null);
    onNavigate(target);
  };

  const clickEntry = (entry: FolderEntry) => {
    if (mode === "project" && entry.is_project) onSelect?.(entry);
    else go(entry.path);
  };

  return (
    <div className={styles.browser}>
      <form
        className={forms.row}
        onSubmit={(event) => {
          event.preventDefault();
          if (typed.trim()) go(typed.trim());
        }}
      >
        <button
          type="button"
          className={buttons.icon}
          aria-label={t("folders.up")}
          title={t("folders.up")}
          disabled={!listing?.parent}
          onClick={() => listing?.parent && go(listing.parent)}
        >
          <ArrowUp size={16} aria-hidden="true" />
        </button>
        <label className="visually-hidden" htmlFor="folder-path">
          {t("folders.path")}
        </label>
        <input
          ref={box}
          id="folder-path"
          className={`${forms.input} ${forms.grow} ${forms.path}`}
          value={typed}
          onChange={(event) => {
            editing.current = true;
            setTyped(event.target.value);
          }}
          spellCheck={false}
        />
        <button type="submit" className={buttons.button}>
          {t("folders.go")}
        </button>
      </form>

      <div className={styles.columns}>
        <nav className={styles.places} aria-label={t("folders.shortcuts")}>
          {listing?.shortcuts.map((shortcut) => {
            const { key, icon: Icon } = SHORTCUTS[shortcut.id];
            return (
              <button key={shortcut.id} type="button" className={styles.place} onClick={() => go(shortcut.path)}>
                <Icon size={14} aria-hidden="true" />
                {t(key)}
              </button>
            );
          })}
          {listing && listing.roots.length > 1 && (
            <>
              <span className={styles.placesHeading}>{t("folders.drives")}</span>
              {listing.roots.map((root) => (
                <button key={root} type="button" className={styles.place} onClick={() => go(root)}>
                  <HardDrive size={14} aria-hidden="true" />
                  {root}
                </button>
              ))}
            </>
          )}
        </nav>

        <div className={styles.listArea}>
          {folders.isPending && <p className={forms.hint}>{t("common.loading")}</p>}
          {folders.isError && (
            <p role="alert" className={forms.error}>
              {errorText(t, folders.error)}
            </p>
          )}
          {listing && (
            <>
              {listing.is_project && <p className={styles.notice}>{t("folders.currentIsProject")}</p>}
              <ul
                className={styles.list}
                aria-label={t(
                  mode !== "file" ? "folders.list" : LIST_TEXT[fileKind],
                  { path: listing.path },
                )}
              >
                {listing.entries.map((entry) => {
                  const isSelected = selected === entry.path;
                  return (
                    <li key={entry.path}>
                      <button
                        type="button"
                        className={isSelected ? `${styles.entry} ${styles.selected}` : styles.entry}
                        aria-pressed={mode === "project" && entry.is_project ? isSelected : undefined}
                        onClick={() => clickEntry(entry)}
                        onDoubleClick={() => (entry.is_project && onActivate ? onActivate(entry) : go(entry.path))}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && entry.is_project && onActivate && isSelected) {
                            event.preventDefault();
                            onActivate(entry);
                          }
                        }}
                      >
                        {entry.is_project ? (
                          <FolderCheck size={16} aria-hidden="true" />
                        ) : (
                          <Folder size={16} aria-hidden="true" />
                        )}
                        <span className={styles.name}>{entry.name}</span>
                        {entry.is_project && <span className={styles.badge}>{t("folders.projectBadge")}</span>}
                      </button>
                    </li>
                  );
                })}
                {mode === "file" &&
                  listing.files.map((file) => {
                    const isSelected = selectedFile === file.path;
                    return (
                      <li key={file.path}>
                        <button
                          type="button"
                          className={isSelected ? `${styles.entry} ${styles.selected}` : styles.entry}
                          aria-pressed={isSelected}
                          onClick={() => onSelectFile?.(file)}
                          onDoubleClick={() => onActivateFile?.(file)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && isSelected && onActivateFile) {
                              event.preventDefault();
                              onActivateFile(file);
                            }
                          }}
                        >
                          {fileKind !== "data" ? (
                            <FileText size={16} aria-hidden="true" />
                          ) : (
                            <FileSpreadsheet size={16} aria-hidden="true" />
                          )}
                          <span className={styles.name}>{file.name}</span>
                          <span className={styles.size}>{formatSize(file.size, i18n.language)}</span>
                        </button>
                      </li>
                    );
                  })}
              </ul>
              {listing.entries.length === 0 && (mode !== "file" || listing.files.length === 0) && (
                <p className={forms.hint}>{t(mode !== "file" ? "folders.empty" : EMPTY_TEXT[fileKind])}</p>
              )}
              {listing.truncated && <p className={forms.hint}>{t("folders.truncated")}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
