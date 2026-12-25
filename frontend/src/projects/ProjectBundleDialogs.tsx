import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  exportProject, inspectProject, readProjectContents, useImportProject, type LeftOut, type ProjectContents, type ProjectPart, type ReceivedProject,
} from "../api/bundles";
import { useFolders, useProject } from "../api/projects";
import type { DataFileEntry } from "../api/types";
import { unsavedScripts, useCodeWorkspace } from "../code/store";
import { valueText } from "../parameters/values";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import { formatSize } from "../ui/format";
import forms from "../ui/forms.module.css";
import { useProjectActions } from "./actions";
import { About, ChooseFileButton, ChooseFileDialog, CodeNote, Failure, FilesOption, FooterError, Option, PackagesNote, RequiredList } from "./bundleParts";
import styles from "./Bundles.module.css";
import { ChooseFolderDialog, joinPath } from "./ChooseFolderDialog";
import { ExportFileDialog } from "./ExportFileDialog";
import { FolderBrowser } from "./FolderBrowser";

const EMPTY: ProjectContents = { name: "", counts: {}, bytes: {}, files: [], parameters: [], requires: [], left_out: [] };
/** What the project is, which always goes. */
const ALWAYS = ["dataset", "pipeline", "workflow", "operation"] as const;

function LeftOutList({ items }: { items: LeftOut[] }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <div className={styles.warning}>
      <p className={styles.heading}>{t("bundles.leftOut")}</p>
      <ul className={styles.list}>
        {items.map((item, index) => (
          <li key={index}>{`${t(`bundles.part_${item.kind}`, { count: 1 })}: ${item.name} (${t(`bundles.reason_${item.reason}`)})`}</li>
        ))}
      </ul>
    </div>
  );
}

/** Send the open project in one file: what it always has, and what goes only when it is ticked. */
export function ExportProjectDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const project = useProject();
  const contents = useQuery({
    queryKey: ["project-contents"], queryFn: readProjectContents, retry: false, staleTime: 0, gcTime: 0,
  });
  const { files, counts, bytes, parameters, requires, left_out: leftOut } = contents.data ?? EMPTY;
  const [parts, setParts] = useState<Partial<Record<ProjectPart, boolean>>>({ script: true });
  const [values, setValues] = useState<Record<string, boolean>>({});
  const unsaved = unsavedScripts({ scripts: useCodeWorkspace((state) => state.scripts) });
  const toggle = (part: ProjectPart) => (checked: boolean) => setParts({ ...parts, [part]: checked });
  const option = (part: ProjectPart) => {
    const count = counts[part] ?? 0;
    if (!count) return null;
    return (
      <Option checked={parts[part] ?? false} onChange={toggle(part)} hint={t(`bundles.${part}Hint`)}>
        {`${t(`bundles.part_${part}`, { count })} (${formatSize(bytes[part] ?? 0, i18n.language)})`}
      </Option>
    );
  };
  const always = ALWAYS.filter((part) => counts[part]).map((part) => t(`bundles.part_${part}`, { count: counts[part] }));

  return (
    <ExportFileDialog
      title={t("bundles.exportProject")}
      description={t("bundles.exportProjectIntro")}
      name={project.data?.temporary ? t("topbar.quickSession") : project.data?.summary.name ?? ""}
      suffix=".broomflow"
      ready={contents.isSuccess}
      write={(target) => exportProject({
        ...target,
        include: (["data", "snapshot", "runs", "script", "version"] as const).filter((part) => parts[part]),
        parameters: parameters.filter((item) => values[item.id] ?? true).map((item) => item.id),
      })}
      done={(result) => (
        <>
          <LeftOutList items={result.left_out} />
          <RequiredList items={result.requires} />
        </>
      )}
      onClose={onClose}
    >
      <Failure error={contents.error} />
      <LeftOutList items={leftOut} />
      <fieldset className={styles.group}>
        <legend>{t("bundles.goes")}</legend>
        {always.length > 0 && <p className={styles.note}>{t("bundles.always", { parts: always.join(", ") })}</p>}
        <FilesOption
          files={files.filter((file) => file.role === "data")}
          checked={parts.data ?? false}
          onChange={toggle("data")}
          label={t("bundles.data")}
          hint={t("bundles.projectDataHint")}
        />
        <FilesOption
          files={files.filter((file) => file.role === "snapshot")}
          checked={parts.snapshot ?? false}
          onChange={toggle("snapshot")}
          label={t("bundles.snapshots")}
          hint={t("bundles.snapshotsHint")}
        />
        {option("script")}
        {option("version")}
        {option("runs")}
      </fieldset>
      {parts.script && unsaved.length > 0 && (
        <p className={styles.warning}>{t("bundles.unsavedScripts", { names: unsaved.join(", ") })}</p>
      )}
      {parameters.length > 0 && (
        <fieldset className={styles.group}>
          <legend>{t("bundles.values")}</legend>
          <p className={forms.hint}>{t("bundles.projectValuesHint")}</p>
          {parameters.map((item) => (
            <Option
              key={item.id}
              checked={values[item.id] ?? true}
              onChange={(checked) => setValues({ ...values, [item.id]: checked })}
            >
              {`${item.id} = ${valueText(t, item.value)}`}
            </Option>
          ))}
        </fieldset>
      )}
      {requires.length > 0 && (
        <p className={styles.note}>{t("bundles.staysHere", { names: requires.map((item) => item.name).join(", ") })}</p>
      )}
    </ExportFileDialog>
  );
}

/** A new project is made from a bundle in two steps: the file, and what it brings. */
export function ImportProjectDialog({ discard, onClose }: { discard: boolean; onClose: () => void }) {
  const [found, setFound] = useState<{ path: string; bundle: ReceivedProject } | null>(null);
  return found
    ? <ReceivedProjectDialog {...found} discard={discard} onBack={() => setFound(null)} onClose={onClose} />
    : <BundleFileDialog onFound={(path, bundle) => setFound({ path, bundle })} onClose={onClose} />;
}

function BundleFileDialog({ onFound, onClose }: { onFound: (path: string, bundle: ReceivedProject) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [folder, setFolder] = useState<string | null>(null);
  const [file, setFile] = useState<DataFileEntry | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const look = async (chosen: DataFileEntry | null) => {
    if (!chosen || pending) return;
    setPending(true);
    setError(null);
    try {
      onFound(chosen.path, await inspectProject(chosen.path));
    } catch (failure) {
      setError(failure);
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("bundles.importProject")}
      description={t("bundles.importProjectIntro")}
      width={760}
      footer={
        <>
          <FooterError error={error} />
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={buttons.primary} disabled={!file || pending} onClick={() => void look(file)}>
            {t("bundles.next")}
          </button>
        </>
      }
    >
      <FolderBrowser
        path={folder}
        mode="file"
        fileKind="bundle"
        onNavigate={setFolder}
        selectedFile={file?.path ?? null}
        onSelectFile={setFile}
        onActivateFile={(entry) => {
          setFile(entry);
          void look(entry);
        }}
      />
    </Dialog>
  );
}

type MissingFile = ReceivedProject["missing"][number];

function ReceivedProjectDialog({ path, bundle, discard, onBack, onClose }: {
  path: string; bundle: ReceivedProject; discard: boolean; onBack: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const { enter } = useProjectActions();
  const importing = useImportProject();
  const defaults = useFolders(null);
  const [name, setName] = useState(bundle.name);
  const [location, setLocation] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, DataFileEntry>>({});
  const [asking, setAsking] = useState<MissingFile | "location" | null>(null);
  const parent = location ?? defaults.data?.default_projects_dir ?? "";
  const { missing } = bundle;

  if (asking === "location") {
    return (
      <ChooseFolderDialog
        initial={parent || null}
        onCancel={() => setAsking(null)}
        onChoose={(folder) => {
          setLocation(folder);
          setAsking(null);
        }}
      />
    );
  }
  if (asking) {
    return (
      <ChooseFileDialog
        title={t("bundles.chooseFor", { name: asking.names.join(", ") })}
        description={t("bundles.itRead", { path: asking.file })}
        action={t("bundles.useFile")}
        onCancel={() => setAsking(null)}
        onChoose={(file, beside) => {
          // the others that are missing, when they are in the same folder
          const found = missing.filter((item) => item.kind === "data" && item.place !== asking.place && !files[item.place])
            .flatMap((item) => beside.filter((other) => other.name === item.file).map((other) => [item.place, other] as const));
          setFiles({ ...files, ...Object.fromEntries([...found, [asking.place, file] as const]) });
          setAsking(null);
        }}
      />
    );
  }

  const submit = async () => {
    if (!name.trim() || !parent || importing.isPending) return;
    try {
      const state = await importing.mutateAsync({
        path, parent, name: name.trim(), discard,
        files: Object.fromEntries(Object.entries(files).map(([place, file]) => [place, file.path])),
      });
      onClose();
      enter(state);
    } catch {
      // shown below
    }
  };
  const parts = ([
    ["dataset", bundle.datasets], ["pipeline", bundle.pipelines], ["workflow", bundle.workflows], ["operation", bundle.operations],
    ["script", bundle.scripts],
  ] as const).filter(([, names]) => names.length);
  const data = missing.filter((item) => item.kind === "data");
  const snapshots = missing.filter((item) => item.kind === "snapshot");
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("bundles.importOf", { name: bundle.name })}
      description={t("bundles.nothingRuns")}
      width={760}
      footer={
        <>
          <FooterError error={importing.error} />
          <button type="button" className={buttons.button} disabled={importing.isPending} onClick={onBack}>{t("bundles.back")}</button>
          <button
            type="submit"
            form="received-project"
            className={buttons.primary}
            disabled={!name.trim() || !parent || importing.isPending}
          >
            {t(importing.isPending ? "bundles.importing" : "bundles.createProject")}
          </button>
        </>
      }
    >
      <About info={bundle} what={t("bundles.project")} />
      <CodeNote functions={bundle.functions} />
      <form
        id="received-project"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className={forms.field}>
          <span className={forms.label}>{t("dialogs.projectName")}</span>
          <input className={forms.input} value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className={forms.field}>
          <span className={forms.label} id="received-location">{t("dialogs.location")}</span>
          <div className={forms.row}>
            <span className={`${forms.path} ${forms.grow}`} aria-labelledby="received-location">
              {parent ? joinPath(parent, name.trim()) : t("common.loading")}
            </span>
            <button type="button" className={buttons.button} onClick={() => setAsking("location")}>{t("dialogs.change")}</button>
          </div>
        </div>
      </form>
      <section aria-labelledby="received-parts" className={styles.group}>
        <h3 id="received-parts" className={styles.heading}>{t("bundles.brings")}</h3>
        <ul className={styles.list}>
          {parts.map(([part, names]) => (
            <li key={part}>{`${t(`bundles.part_${part}`, { count: names.length })}: ${names.join(", ")}`}</li>
          ))}
          {bundle.runs && <li>{t("bundles.bringsRuns")}</li>}
          {!parts.length && !bundle.runs && <li>{t("bundles.emptyProject")}</li>}
        </ul>
      </section>
      {data.length > 0 && (
        <section aria-labelledby="received-missing" className={styles.group}>
          <h3 id="received-missing" className={styles.heading}>{t("bundles.missingFiles")}</h3>
          <p className={forms.hint}>{t("bundles.missingFilesHint")}</p>
          {data.map((item) => (
            <div key={item.place} className={forms.row}>
              <span className={forms.grow}>
                {item.names.join(", ")}
                <span className={`${forms.hint} ${forms.path}`} style={{ display: "block" }}>
                  {files[item.place]?.path ?? t("bundles.notHere", { file: item.file })}
                </span>
              </span>
              <ChooseFileButton name={item.names.join(", ")} onClick={() => setAsking(item)} />
            </div>
          ))}
        </section>
      )}
      {snapshots.length > 0 && (
        <p className={styles.note}>
          {t("bundles.missingSnapshots", { names: [...new Set(snapshots.flatMap((item) => item.names))].join(", ") })}
        </p>
      )}
      {bundle.parameters.length > 0 && (
        <p className={styles.note}>{t("bundles.missingValues", { names: bundle.parameters.map((item) => item.name).join(", ") })}</p>
      )}
      {bundle.skipped.length > 0 && (
        <p className={styles.warning}>{t("bundles.skipped", { names: bundle.skipped.join(", ") })}</p>
      )}
      <PackagesNote info={bundle} />
    </Dialog>
  );
}
