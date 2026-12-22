import { Check, CircleAlert, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ApiError, ownTasks } from "../api/client";
import { useDataFiles, useImportDataset, useSeparators } from "../api/datasets";
import { useProject } from "../api/projects";
import { cancelTask, useTasks } from "../api/tasks";
import type { FolderFile } from "../api/types";
import codeStyles from "../code/Code.module.css";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import { formatSize } from "../ui/format";
import forms from "../ui/forms.module.css";
import {
  choiceOptions, defaultChoice, defaultNames, FILE_TYPES, importRequest, listed, otherSeparator, type FileType, type ReadChoice,
} from "./folderImport";
import importStyles from "./ImportDialog.module.css";
import styles from "./ImportFolderDialog.module.css";
import { FilePreview, ReadFields, useReadForm, useSeparatorLabel, type ReadForm } from "./ReadForm";
import { useWorkspaceDialogs } from "./store";
import workspace from "./Workspace.module.css";

const NO_FILES: FolderFile[] = [];

/** What is being configured: every file of a type, or one file. */
type Selected = { type: FileType } | { path: string };
/** What became of a file: ``error`` keeps what the import answered. */
type Result = { state: "importing" | "done" } | { state: "failed"; error: unknown };

interface ImportFolderDialogProps {
  folder: string;
  /** What had the focus before the import dialog, which this one replaces. */
  opener: HTMLElement | null;
  onBack: () => void;
  onClose: () => void;
}

/**
 * Import the data files of a folder, each as a dataset, in two steps. First the files found, with those of the
 * subfolders if asked, to choose which ones. Then how they are read: once for all the files of a type, and any file
 * can have options of its own, always with a preview. They are imported one after another: one that fails is kept with
 * its error, to change its options and try again, and does not stop the others.
 */
export function ImportFolderDialog({ folder, opener, onBack, onClose }: ImportFolderDialogProps) {
  const { t, i18n } = useTranslation();
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const { defaultEngine } = useWorkspaceDialogs();
  const project = useProject();
  const importDataset = useImportDataset();
  const tasks = useTasks();

  // first step: which files. ``queue`` is what was chosen, once the second step starts
  const [recursive, setRecursive] = useState(false);
  const scan = useDataFiles(folder, recursive);
  const found = scan.data?.files ?? NO_FILES;
  const [decided, setDecided] = useState<Record<string, boolean>>({});
  const [queue, setQueue] = useState<FolderFile[] | null>(null);
  const sources = project.data?.manifest.sources;
  const inProject = useMemo(
    () => new Set(Object.values(sources ?? {}).flatMap((source) => [source.path, source.converted_from ?? ""])),
    [sources],
  );
  // a pickle can run code, and what is already in the project would be there twice: the user chooses them
  const isChosen = (file: FolderFile) =>
    decided[file.path] ?? (file.file_type !== "pickle" && !inProject.has(file.path));
  const chosen = found.filter(isChosen);

  // second step: how they are read
  const [shared, setShared] = useState<Partial<Record<FileType, ReadChoice>>>({});
  const [own, setOwn] = useState<Record<string, ReadChoice>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [trusted, setTrusted] = useState<ReadonlySet<string>>(new Set());
  const [copy, setCopy] = useState(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [running, setRunning] = useState<{ n: number; total: number; file: string } | null>(null);
  const stopping = useRef(false);

  const files = queue ?? NO_FILES;
  const usual = useMemo(() => defaultNames(files), [files]);
  const separators = useSeparators(useMemo(
    () => files.filter((file) => file.file_type === "csv").map((file) => file.path), [files]));
  const sharedChoice = (type: string) => shared[type as FileType] ?? defaultChoice(defaultEngine);
  const choiceOf = (file: FolderFile) => own[file.path] ?? sharedChoice(file.file_type);
  const misread = (file: FolderFile) => otherSeparator(choiceOf(file), separators.data?.[file.path]);
  const isDone = (file: FolderFile) => results[file.path]?.state === "done";
  const left = files.filter((file) => !isDone(file));
  const failed = left.filter((file) => results[file.path]?.state === "failed");
  const untrusted = left.filter((file) => file.file_type === "pickle" && !trusted.has(file.path));
  const isIncomplete = (file: FolderFile) => choiceOptions(file.file_type, choiceOf(file), true) === null;
  const incomplete = left.some(isIncomplete);
  const canRun = !running && left.length > 0 && untrusted.length === 0 && !incomplete;

  const trust = (paths: string[], value: boolean) =>
    setTrusted((before) => {
      const after = new Set(before);
      paths.forEach((path) => (value ? after.add(path) : after.delete(path)));
      return after;
    });
  const setOwnChoice = (path: string, choice: ReadChoice | null) =>
    setOwn(({ [path]: _, ...others }) => (choice ? { ...others, [path]: choice } : others));

  const configure = () => {
    setQueue(chosen);
    setResults({});
    setSelected({ type: FILE_TYPES.find((type) => chosen.some((file) => file.file_type === type))! });
  };
  const run = async () => {
    if (!canRun) return;
    stopping.current = false;
    let first = left.length === files.length; // the first one imported is the one shown
    let firstFailed: string | null = null;
    let pending = 0;
    for (const [i, file] of left.entries()) {
      if (stopping.current) {
        pending += 1;
        continue;
      }
      const request = importRequest(file, choiceOf(file), trusted.has(file.path),
        { name: names[file.path]?.trim() || usual[file.path], copy, activate: first })!;
      setRunning({ n: i + 1, total: left.length, file: file.name });
      setResults((before) => ({ ...before, [file.path]: { state: "importing" } }));
      try {
        await importDataset.mutateAsync(request);
        first = false;
        setResults((before) => ({ ...before, [file.path]: { state: "done" } }));
        setDecided(({ [file.path]: _, ...others }) => others);
      } catch (error) {
        const stopped = stopping.current && error instanceof ApiError && error.code === "task_cancelled";
        if (stopped) pending += 1;
        else firstFailed ??= file.path;
        setResults(({ [file.path]: _, ...others }) =>
          stopped ? others : { ...others, [file.path]: { state: "failed", error } });
      }
    }
    setRunning(null);
    if (firstFailed) setSelected({ path: firstFailed });
    else if (pending === 0) onClose();
  };
  /** The file being read stops as soon as it can; the ones after it are not read. */
  const stop = () => {
    stopping.current = true;
    tasks
      .filter((task) => task.kind === "import" && ownTasks.has(task.id)) // not those of another window
      .forEach((task) => void cancelTask(task.id).catch(() => undefined));
  };

  if (!queue) {
    return (
      <Dialog
        open
        opener={opener}
        onOpenChange={(open) => !open && onClose()}
        title={t("importFolder.title")}
        description={t("importFolder.chooseIntro")}
        width={860}
        footer={
          <>
            <button type="button" className={`${buttons.button} ${importStyles.back}`} onClick={onBack}>
              {t("import.back")}
            </button>
            <button type="button" className={buttons.button} onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className={buttons.primary}
              disabled={chosen.length === 0 || scan.isPlaceholderData}
              onClick={configure}
            >
              {t("import.next")}
            </button>
          </>
        }
      >
        <p className={`${forms.hint} ${forms.path}`}>{scan.data?.path ?? folder}</p>
        <label className={workspace.check}>
          <input type="checkbox" checked={recursive} onChange={(event) => setRecursive(event.target.checked)} />
          <span>{t("importFolder.recursive")}</span>
        </label>
        {scan.isError ? (
          <p role="alert" className={forms.error}>
            {errorText(t, scan.error)}
          </p>
        ) : scan.data ? (
          <FileTable
            files={found}
            searching={scan.isPlaceholderData}
            isChosen={isChosen}
            inProject={inProject}
            onChoose={(paths, value) =>
              setDecided((before) => ({ ...before, ...Object.fromEntries(paths.map((path) => [path, value])) }))}
          />
        ) : (
          <p className={forms.hint}>{t("importFolder.searching")}</p>
        )}
        {scan.data?.truncated && (
          <p className={importStyles.notice}>
            {t("importFolder.truncated", { count: found.length, files: number.format(found.length) })}
          </p>
        )}
        {scan.data && scan.data.unreadable.length > 0 && (
          <p className={importStyles.notice}>
            {t("importFolder.unreadable", { folders: listed(scan.data.unreadable) })}
          </p>
        )}
      </Dialog>
    );
  }

  const file = selected && "path" in selected ? files.find((item) => item.path === selected.path) : undefined;
  const type = file ? (file.file_type as FileType) : (selected as { type: FileType }).type;
  const progress = running
    ? t("importFolder.progress", { n: number.format(running.n), total: number.format(running.total), file: running.file })
    : failed.length > 0
      ? t("importFolder.failed", { count: failed.length })
      : incomplete
        ? t("importFolder.incomplete")
        : untrusted.length > 0
          ? t("importFolder.needsTrust", { count: untrusted.length })
          : "";

  return (
    <Dialog
      open
      opener={opener}
      onOpenChange={(open) => !open && (running ? stop() : onClose())}
      title={t("importFolder.configureTitle", { count: files.length, files: number.format(files.length) })}
      description={t("importFolder.configureIntro")}
      width={1200}
      footer={
        <>
          <button type="button" className={buttons.button} disabled={running !== null} onClick={() => setQueue(null)}>
            {t("import.back")}
          </button>
          <p role="status" className={failed.length > 0 && !running ? styles.failure : styles.progress}>
            {progress}
          </p>
          <button type="button" className={buttons.button} onClick={running ? stop : onClose}>
            {t(running ? "importFolder.stop" : files.some(isDone) ? "common.close" : "common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!canRun}
            onClick={() => void run()}
          >
            {running
              ? t("import.importing")
              : t("importFolder.action", { count: left.length, files: number.format(left.length) })}
          </button>
        </>
      }
    >
      <fieldset className={styles.configure} disabled={running !== null}>
        <div className={styles.side}>
          <ul className={styles.tree} aria-label={t("importFolder.tree")}>
            {FILE_TYPES.filter((value) => files.some((item) => item.file_type === value)).map((value) => (
              <li key={value}>
                <button
                  type="button"
                  className={!file && type === value ? `${styles.group} ${styles.selected}` : styles.group}
                  aria-current={!file && type === value ? "true" : undefined}
                  onClick={() => setSelected({ type: value })}
                >
                  <span className={styles.itemName}>{t(`importFolder.type_${value}`)}</span>{" "}
                  <span className={styles.count}>{number.format(files.filter((item) => item.file_type === value).length)}</span>
                </button>
                <ul className={styles.files}>
                  {files.filter((item) => item.file_type === value).map((item) => (
                    <TreeFile
                      key={item.path}
                      file={item}
                      selected={file?.path === item.path}
                      own={item.path in own}
                      result={results[item.path]}
                      warning={
                        isIncomplete(item)
                          ? t("importFolder.incompleteFile")
                          : value === "pickle" && !trusted.has(item.path)
                            ? t("importFolder.notTrusted")
                            : misread(item) !== null
                              ? t("importFolder.otherSeparator")
                              : null
                      }
                      onSelect={() => setSelected({ path: item.path })}
                    />
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <label className={workspace.check}>
            <input type="checkbox" checked={copy} onChange={(event) => setCopy(event.target.checked)} />
            <span>{t("importFolder.copy")}</span>
          </label>
        </div>

        {file ? (
          <OneFile
            key={file.path}
            file={file}
            own={own[file.path]}
            shared={sharedChoice(type)}
            detected={misread(file)}
            trusted={trusted.has(file.path)}
            onTrust={(value) => trust([file.path], value)}
            name={names[file.path] ?? ""}
            usualName={usual[file.path]}
            onName={(value) => setNames((before) => ({ ...before, [file.path]: value }))}
            error={results[file.path]?.state === "failed" ? (results[file.path] as { error: unknown }).error : null}
            onOwn={(choice) => setOwnChoice(file.path, choice)}
          />
        ) : (
          <WholeType
            key={type}
            type={type}
            files={files.filter((item) => item.file_type === type)}
            choice={sharedChoice(type)}
            hasOwn={(item) => item.path in own}
            trusted={trusted}
            onTrust={trust}
            misread={misread}
            onSeparators={(items) => items.forEach((item) => setOwnChoice(item.path, { ...choiceOf(item), sep: misread(item)! }))}
            onChange={(choice) => setShared((before) => ({ ...before, [type]: choice }))}
          />
        )}
      </fieldset>
    </Dialog>
  );
}

interface FileTableProps {
  files: FolderFile[];
  /** The list is of an earlier search: the new one has not ended. */
  searching: boolean;
  isChosen: (file: FolderFile) => boolean;
  inProject: ReadonlySet<string>;
  onChoose: (paths: string[], value: boolean) => void;
}

/** The files found, with a box to choose each one or all those the filters show. */
function FileTable({ files, searching, isChosen, inProject, onChoose }: FileTableProps) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const [text, setText] = useState("");
  const [type, setType] = useState("");
  const wanted = text.trim().toLowerCase();
  const shown = files.filter(
    (file) => (!type || file.file_type === type) && (!wanted || file.relative_path.toLowerCase().includes(wanted)),
  );
  const chosen = files.filter(isChosen);
  const chosenShown = shown.filter(isChosen).length;
  const types = FILE_TYPES.filter((value) => files.some((file) => file.file_type === value));

  if (files.length === 0) return <p className={styles.empty}>{t(searching ? "importFolder.searching" : "importFolder.none")}</p>;
  return (
    <>
      <div className={styles.filters}>
        <input
          type="search"
          className={`${forms.input} ${forms.grow}`}
          aria-label={t("importFolder.filterName")}
          placeholder={t("importFolder.filterName")}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <select
          className={forms.input}
          aria-label={t("importFolder.filterType")}
          value={types.some((value) => value === type) ? type : ""}
          onChange={(event) => setType(event.target.value)}
        >
          <option value="">{t("importFolder.allTypes")}</option>
          {types.map((value) => (
            <option key={value} value={value}>
              {t(`importFolder.type_${value}`)} ({number.format(files.filter((file) => file.file_type === value).length)})
            </option>
          ))}
        </select>
      </div>
      <div
        className={searching ? `${styles.scroll} ${importStyles.stale}` : styles.scroll}
        tabIndex={0}
        role="region"
        aria-label={t("importFolder.found")}
        aria-busy={searching}
      >
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.box}>
                <input
                  type="checkbox"
                  aria-label={t("importFolder.chooseShown")}
                  checked={shown.length > 0 && chosenShown === shown.length}
                  ref={(box) => {
                    if (box) box.indeterminate = chosenShown > 0 && chosenShown < shown.length;
                  }}
                  disabled={shown.length === 0}
                  onChange={(event) => onChoose(shown.map((file) => file.path), event.target.checked)}
                />
              </th>
              <th scope="col">{t("importFolder.file")}</th>
              <th scope="col">{t("importFolder.type")}</th>
              <th scope="col" className={styles.right}>{t("importFolder.size")}</th>
              <th scope="col">{t("importFolder.modified")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((file) => {
              const subfolder = file.relative_path.slice(0, file.relative_path.length - file.name.length);
              return (
                <tr key={file.path}>
                  <td className={styles.box}>
                    <input
                      type="checkbox"
                      aria-label={file.relative_path}
                      checked={isChosen(file)}
                      onChange={(event) => onChoose([file.path], event.target.checked)}
                    />
                  </td>
                  <td className={styles.fileCell} title={file.relative_path} onClick={() => onChoose([file.path], !isChosen(file))}>
                    {subfolder && <span className={styles.subfolder}>{subfolder}</span>}
                    {file.name}
                    {inProject.has(file.path) && <span className={styles.badge}>{t("importFolder.inProject")}</span>}
                  </td>
                  <td>{t(`importFolder.type_${file.file_type}`)}</td>
                  <td className={styles.right}>{formatSize(file.size, i18n.language)}</td>
                  <td>{date.format(new Date(file.modified * 1000))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 && <p className={styles.empty}>{t("importFolder.noneShown")}</p>}
      </div>
      <p role="status" className={styles.summary}>
        {searching
          ? t("importFolder.searching")
          : t("importFolder.chosen", {
              count: files.length, chosen: number.format(chosen.length), total: number.format(files.length),
              size: formatSize(chosen.reduce((sum, file) => sum + file.size, 0), i18n.language),
            })}
      </p>
      {files.some((file) => file.file_type === "pickle" && !isChosen(file)) && (
        <p className={forms.hint}>{t("importFolder.pickleHint")}</p>
      )}
    </>
  );
}

interface TreeFileProps {
  file: FolderFile;
  selected: boolean;
  own: boolean;
  result: Result | undefined;
  warning: string | null;
  onSelect: () => void;
}

/** A file of the second step: whether it has options of its own, something to look at, or how its import went. */
function TreeFile({ file, selected, own, result, warning, onSelect }: TreeFileProps) {
  const { t } = useTranslation();
  const state = result?.state;
  let flag: ReactNode = null;
  if (state === "done") {
    flag = <Check size={14} role="img" className={styles.done} aria-label={t("importFolder.state_done")} />;
  } else if (state === "importing") {
    flag = <LoaderCircle size={14} role="img" className={codeStyles.spin} aria-label={t("importFolder.state_importing")} />;
  } else if (state === "failed") {
    flag = <CircleAlert size={14} role="img" className={styles.failedIcon} aria-label={t("importFolder.state_failed")} />;
  } else if (warning) {
    flag = <TriangleAlert size={14} role="img" className={styles.warnIcon} aria-label={warning} />;
  }
  return (
    <li>
      <button
        type="button"
        className={selected ? `${styles.item} ${styles.selected}` : styles.item}
        aria-current={selected ? "true" : undefined}
        title={file.relative_path}
        disabled={state === "done"}
        onClick={onSelect}
      >
        <span className={styles.itemName}>{file.relative_path}</span>{" "}
        {own && <span className={styles.badge}>{t("importFolder.own")}</span>} {flag}
      </button>
    </li>
  );
}

/** The form of a type or of a file, which tells ``onChange`` (if there is one) how it is left. */
function useChoiceForm(
  file: FolderFile | undefined, type: FileType, start: ReadChoice, trusted: boolean, shared: boolean,
  onChange: ((choice: ReadChoice) => void) | undefined,
): ReadForm {
  const form = useReadForm(file ? { path: file.path } : null, type, start, trusted, shared);
  const choice: ReadChoice = {
    // a custom one not written yet is not "the one of the extension": a space, which is not valid
    sep: form.sepChoice === "custom" ? form.customSep || " " : form.sepChoice,
    encoding: form.encoding, sheet: form.sheet, engine: form.engine, sample: form.draft, request: form.draft ? form.request : undefined,
  };
  const written = JSON.stringify(choice);
  useEffect(() => onChange?.(choice), [written]);
  return form;
}

function Trust({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  const { t } = useTranslation();
  return (
    <div className={importStyles.trust}>
      <p>{t("import.pickleWarning")}</p>
      <label className={workspace.check}>
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        <span>{label}</span>
      </label>
    </div>
  );
}

interface WholeTypeProps {
  type: FileType;
  files: FolderFile[];
  choice: ReadChoice;
  hasOwn: (file: FolderFile) => boolean;
  trusted: ReadonlySet<string>;
  onTrust: (paths: string[], value: boolean) => void;
  misread: (file: FolderFile) => string | null;
  /** Give each of these files the separator its first lines show. */
  onSeparators: (files: FolderFile[]) => void;
  onChange: (choice: ReadChoice) => void;
}

/** The options of all the files of a type but those with their own, previewed on any of them. */
function WholeType({ type, files, choice, hasOwn, trusted, onTrust, misread, onSeparators, onChange }: WholeTypeProps) {
  const { t, i18n } = useTranslation();
  const [path, setPath] = useState<string | null>(null);
  const [start] = useState(choice);
  const sharing = files.filter((file) => !hasOwn(file));
  const file = sharing.find((item) => item.path === path) ?? sharing[0];
  const others = sharing.filter((item) => misread(item) !== null);
  const separate = files.length - sharing.length;
  // when one separator would do for all of them, the preview already offers it
  const mixed = others.length > 0 && (others.length < sharing.length || new Set(others.map(misread)).size > 1);
  const form = useChoiceForm(file, type, start, Boolean(file && trusted.has(file.path)), true, onChange);
  return (
    <>
      <div className={importStyles.options}>
        <h3 className={styles.heading}>{t(`importFolder.all_${type}`)}</h3>
        <p className={styles.about}>
          {separate === 0
            ? t("importFolder.allShare")
            : t("importFolder.someOwn", { count: separate, files: new Intl.NumberFormat(i18n.language).format(separate) })}
        </p>
        {type === "pickle" && (
          <Trust
            checked={files.every((item) => trusted.has(item.path))}
            onChange={(value) => onTrust(files.map((item) => item.path), value)}
            label={t("importFolder.trustAll", { count: files.length })}
          />
        )}
        {mixed && (
          <div className={styles.mixed}>
            <p>{t("importFolder.mixed", { count: others.length, files: listed(others.map((item) => item.relative_path)) })}</p>
            <button type="button" className={buttons.button} onClick={() => onSeparators(others)}>
              {t("importFolder.useEach")}
            </button>
          </div>
        )}
        {file && (
          <div className={forms.field}>
            <label className={forms.label} htmlFor="import-preview-file">
              {t("importFolder.previewFile")}
            </label>
            <select id="import-preview-file" className={forms.input} value={file.path} onChange={(event) => setPath(event.target.value)}>
              {sharing.map((item) => (
                <option key={item.path} value={item.path}>
                  {item.relative_path}
                </option>
              ))}
            </select>
          </div>
        )}
        <ReadFields form={form} />
      </div>
      {file ? <FilePreview form={form} /> : <div />}
    </>
  );
}

interface OneFileProps {
  file: FolderFile;
  /** Its own options; without them it is read with ``shared``, those of its type. */
  own: ReadChoice | undefined;
  shared: ReadChoice;
  detected: string | null;
  trusted: boolean;
  onTrust: (value: boolean) => void;
  name: string;
  usualName: string;
  onName: (value: string) => void;
  error: unknown;
  onOwn: (choice: ReadChoice | null) => void;
}

/** One file: the name of its dataset and whether it is read like the others of its type or in its own way. */
function OneFile({ file, own, shared, detected, trusted, onTrust, name, usualName, onName, error, onOwn }: OneFileProps) {
  const { t } = useTranslation();
  const separatorLabel = useSeparatorLabel();
  const type = file.file_type as FileType;
  const form = useChoiceForm(file, type, own ?? shared, trusted, !own, own ? onOwn : undefined);
  const change = (choice: ReadChoice | null) => {
    onOwn(choice);
    form.restart(choice ?? shared);
  };
  return (
    <>
      <div className={importStyles.options}>
        <h3 className={styles.heading}>{file.name}</h3>
        {error !== null && !form.preview.error && ( // the preview already shows it
          <p role="alert" className={importStyles.error}>
            {errorText(t, error)}
          </p>
        )}
        <div className={forms.field}>
          <label className={forms.label} htmlFor="import-name">
            {t("import.name")}
          </label>
          <input
            id="import-name"
            className={forms.input}
            value={name}
            placeholder={usualName}
            onChange={(event) => onName(event.target.value)}
          />
      </div>
      {type === "pickle" && <Trust checked={trusted} onChange={onTrust} label={t("import.trust")} />}
      <div role="radiogroup" className={styles.ways} aria-label={t("importFolder.way")}>
        <label>
          <input type="radio" name="import-way" checked={!own} onChange={() => change(null)} />
          <span>{t(`importFolder.wayShared_${type}`)}</span>
        </label>
        <label>
          <input type="radio" name="import-way" checked={Boolean(own)} onChange={() => change({ ...shared })} />
          <span>{t("importFolder.wayOwn")}</span>
        </label>
      </div>
      {!own && detected && (
        <div className={styles.mixed}>
          <p>{t("import.detected", { separator: separatorLabel(detected) })}</p>
          <button type="button" className={buttons.button} onClick={() => change({ ...shared, sep: detected })}>
            {t("importFolder.useHere")}
          </button>
        </div>
      )}
        {own && <ReadFields form={form} />}
      </div>
      <FilePreview form={form} suggest={Boolean(own)} />
    </>
  );
}
