import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  exportWorkflow, inspectWorkflow, readWorkflowContents, useImportWorkflow,
  type ComingSource, type Lacking, type ReceivedWorkflow, type SourceChoice, type WorkflowContents,
} from "../../api/bundles";
import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import type { DataFileEntry, DatasetEntry, ProjectState } from "../../api/types";
import type { Workflow, WorkflowNode } from "../../api/workflows";
import { nodeTitle } from "../../code/nodeTitle";
import { valueText } from "../../parameters/values";
import {
  About, ChooseFileButton, ChooseFileDialog, CodeNote, Failure, FilesOption, FooterError, Option, PackagesNote, RequiredList,
} from "../../projects/bundleParts";
import styles from "../../projects/Bundles.module.css";
import { ExportFileDialog } from "../../projects/ExportFileDialog";
import { FolderBrowser } from "../../projects/FolderBrowser";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import { formatSize } from "../../ui/format";
import forms from "../../ui/forms.module.css";
import { HelpLink } from "../../wiki/HelpLink";

/** The answer of creating or importing a workflow. */
export type Added = ProjectState & { workflow: Workflow };

const NOTHING: WorkflowContents = { files: [], runs: 0, inherited: [], live: [] };

export function ExportWorkflowDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const contents = useQuery({
    queryKey: ["workflow-contents", id], queryFn: () => readWorkflowContents(id), retry: false, staleTime: 0, gcTime: 0,
  });
  const { files, runs: count, inherited, live } = contents.data ?? NOTHING;
  const [format, setFormat] = useState<"json" | "bundle">("json");
  const [data, setData] = useState(false);
  const [snapshots, setSnapshots] = useState(false);
  const [runs, setRuns] = useState(false);
  const [follow, setFollow] = useState(false);
  const [decided, setDecided] = useState<Record<string, boolean>>({});
  /** A value of this computer goes only when it is ticked: it can be a password. */
  const goes = (item: WorkflowContents["inherited"][number]) => decided[item.id] ?? item.level === "project";
  const bundle = format === "bundle";
  const frozen = files.filter((file) => file.role === "snapshot");

  return (
    <ExportFileDialog
      title={t("pipeline.exportTitle")}
      help={<HelpLink topic="dialog.export" about={t("pipeline.exportTitle")} apart />}
      name={name}
      suffix={bundle ? ".broomflow" : ".json"}
      ready={contents.isSuccess}
      write={(target) => exportWorkflow(id, {
        ...target, format, data, snapshots, runs, follow, parameters: inherited.filter(goes).map((item) => item.id),
      })}
      done={(result) => (
        <>
          {result.pinned.length > 0 && (
            <p className={styles.note}>{t("pipeline.exportedPinned", { names: result.pinned.join(", ") })}</p>
          )}
          {result.inherited.length > 0 && (
            <p className={styles.note}>{t("parameters.exported", { names: result.inherited.join(", ") })}</p>
          )}
          <RequiredList items={result.requires} />
        </>
      )}
      onClose={onClose}
    >
      <Failure error={contents.error} />
      <fieldset className={styles.group}>
        <legend>{t("bundles.format")}</legend>
        {(["json", "bundle"] as const).map((item) => (
          <label key={item} className={styles.option}>
            <input type="radio" name="export-format" checked={format === item} onChange={() => setFormat(item)} />
            <span>
              {t(`bundles.format_${item}`)}
              <small>{t(`bundles.format_${item}Hint`)}</small>
            </span>
          </label>
        ))}
        {!bundle && frozen.length > 0 && <p className={forms.hint}>{t("bundles.frozenBeside")}</p>}
      </fieldset>
      {bundle && (files.length > 0 || count > 0) && (
        <fieldset className={styles.group}>
          <legend>{t("bundles.goes")}</legend>
          <FilesOption
            files={files.filter((file) => file.role === "data")}
            checked={data}
            onChange={setData}
            label={t("bundles.data")}
            hint={t("bundles.dataHint")}
          />
          <FilesOption files={frozen} checked={snapshots} onChange={setSnapshots} label={t("bundles.frozen")} hint={t("bundles.frozenHint")} />
          {count > 0 && (
            <Option checked={runs} onChange={setRuns} hint={t("bundles.runsHint")}>{t("bundles.runs", { count })}</Option>
          )}
        </fieldset>
      )}
      {inherited.length > 0 && (
        <fieldset className={styles.group}>
          <legend>{t("bundles.values")}</legend>
          <p className={forms.hint}>{t("bundles.valuesHint")}</p>
          {inherited.map((item) => (
            <Option key={item.id} checked={goes(item)} onChange={(checked) => setDecided({ ...decided, [item.id]: checked })}>
              {`${item.id} = ${valueText(t, item.value)} (${t(`parameters.level_${item.level}`)})`}
            </Option>
          ))}
        </fieldset>
      )}
      {live.length > 0 && (
        <fieldset className={styles.group}>
          <legend>{t("bundles.follows")}</legend>
          <Option checked={follow} onChange={setFollow} hint={t("bundles.followHint")}>
            {t("bundles.follow", { names: live.join(", ") })}
          </Option>
        </fieldset>
      )}
    </ExportFileDialog>
  );
}

/** A workflow of the project is made from a file in two steps: the file, and what it brings. */
export function ImportWorkflowDialog({ onAdded, onClose }: { onAdded: (state: Added) => void; onClose: () => void }) {
  const [found, setFound] = useState<{ path: string; workflow: ReceivedWorkflow } | null>(null);
  return found
    ? <ReceivedWorkflowDialog {...found} onAdded={onAdded} onBack={() => setFound(null)} onClose={onClose} />
    : <WorkflowFileDialog onFound={(path, workflow) => setFound({ path, workflow })} onClose={onClose} />;
}

function WorkflowFileDialog({ onFound, onClose }: {
  onFound: (path: string, workflow: ReceivedWorkflow) => void; onClose: () => void;
}) {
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
      onFound(chosen.path, await inspectWorkflow(chosen.path));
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
      title={t("pipeline.importTitle")}
      help={<HelpLink topic="dialog.import" about={t("pipeline.importTitle")} apart />}
      description={t("pipeline.importIntro")}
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
        fileKind="workflow"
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

/** What a source reads: ``OWN``, the file it says; ``LATER``; the id of a dataset; or another file. */
const OWN = "own";
const LATER = "later";
const DATASET = "dataset:";
const FILE = "file";

const here = (source: ComingSource) => source.status === "inside" || source.status === "found";

/** Its own file when it is here, or the dataset with its name. Otherwise it is for later. */
const usual = (source: ComingSource) => (here(source) ? OWN : source.dataset ? `${DATASET}${source.dataset}` : source.path ? OWN : LATER);

function ReceivedWorkflowDialog({ path, workflow, onAdded, onBack, onClose }: {
  path: string; workflow: ReceivedWorkflow; onAdded: (state: Added) => void; onBack: () => void; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const importing = useImportWorkflow();
  const project = useProject();
  const operations = useOperations(i18n.language).data ?? [];
  const datasets = project.data?.manifest.datasets ?? [];
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, DataFileEntry>>({});
  const [asking, setAsking] = useState<ComingSource | null>(null);
  const { sources, missing } = workflow;
  const readBy = (source: ComingSource) => chosen[source.node] ?? usual(source);

  if (asking) {
    return (
      <ChooseFileDialog
        title={t("bundles.chooseFor", { name: asking.name })}
        description={asking.path && t("bundles.itRead", { path: asking.path })}
        action={t("bundles.useFile")}
        onCancel={() => setAsking(null)}
        onChoose={(file, beside) => {
          // the others that are not here, when they are in the same folder
          const found = sources.filter((source) => source.status === "missing" && readBy(source) === OWN && source.node !== asking.node)
            .flatMap((source) => beside.filter((item) => item.name === source.file).map((item) => [source.node, item] as const));
          const taken = Object.fromEntries([...found, [asking.node, file] as const]);
          setFiles({ ...files, ...taken });
          setChosen({ ...chosen, ...Object.fromEntries(Object.keys(taken).map((node) => [node, FILE])) });
          setAsking(null);
        }}
      />
    );
  }

  const submit = async () => {
    if (importing.isPending) return;
    const choices: Record<string, SourceChoice> = {};
    for (const source of sources) {
      const choice = readBy(source);
      if (choice === FILE) choices[source.node] = { file: files[source.node].path };
      else if (choice.startsWith(DATASET)) choices[source.node] = { dataset: choice.slice(DATASET.length) };
      else if (choice === OWN) choices[source.node] = { own: true };
    }
    try {
      onAdded(await importing.mutateAsync({ path, sources: choices }));
    } catch {
      // shown below
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("bundles.importOf", { name: workflow.name })}
      help={<HelpLink topic="dialog.import" about={t("bundles.importOf", { name: workflow.name })} apart />}
      description={t("bundles.nothingRuns")}
      width={760}
      footer={
        <>
          <FooterError error={importing.error} />
          <button type="button" className={buttons.button} disabled={importing.isPending} onClick={onBack}>{t("bundles.back")}</button>
          <button type="button" className={buttons.primary} disabled={importing.isPending} onClick={() => void submit()}>
            {t(importing.isPending ? "bundles.importing" : "pipeline.importAction")}
          </button>
        </>
      }
    >
      <About info={workflow} what={t("bundles.nodes", { count: workflow.nodes })} />
      <CodeNote functions={workflow.functions} />
      {sources.length > 0 && (
        <section className={styles.group} aria-labelledby="coming-sources">
          <h3 id="coming-sources" className={styles.heading}>{t("bundles.sources")}</h3>
          {sources.map((source) => (
            <SourceField
              key={source.node}
              source={source}
              value={readBy(source)}
              file={files[source.node]}
              datasets={datasets}
              onChange={(value) => setChosen({ ...chosen, [source.node]: value })}
              onAsk={() => setAsking(source)}
            />
          ))}
        </section>
      )}
      {missing.length > 0 && (
        <section aria-labelledby="coming-missing" className={styles.group}>
          <h3 id="coming-missing" className={styles.heading}>{t("bundles.lacks")}</h3>
          <ul className={styles.list}>
            {missing.map((item, index) => <li key={index}><Lack item={item} operations={operations} /></li>)}
          </ul>
        </section>
      )}
      {workflow.runs && <p className={styles.note}>{t("bundles.bringsRuns")}</p>}
      <PackagesNote info={workflow} />
    </Dialog>
  );
}

function Lack({ item, operations }: { item: Lacking; operations: NonNullable<ReturnType<typeof useOperations>["data"]> }) {
  const { t } = useTranslation();
  const nodes = item.nodes.map((node) => nodeTitle(t, node as WorkflowNode, operations)).join(", ");
  return <>{t(`bundles.lacks_${item.kind}`, { nodes, name: item.name, file: item.file })}</>;
}

function SourceField({ source, value, file, datasets, onChange, onAsk }: {
  source: ComingSource; value: string; file: DataFileEntry | undefined; datasets: DatasetEntry[];
  onChange: (value: string) => void; onAsk: () => void;
}) {
  const { t, i18n } = useTranslation();
  const size = source.bytes === null ? "" : formatSize(source.bytes, i18n.language);
  const waits = value === LATER || (value === OWN && !here(source));
  return (
    <div className={styles.source}>
      <label className={forms.label} htmlFor={`source-${source.node}`}>{source.name}</label>
      <div className={forms.row}>
        <select
          id={`source-${source.node}`}
          className={`${forms.input} ${forms.grow}`}
          value={value}
          aria-describedby={waits ? `waits-${source.node}` : undefined}
          onChange={(event) => onChange(event.target.value)}
        >
          {source.path !== null && <option value={OWN}>{t(`bundles.own_${source.status}`, { file: source.file, size })}</option>}
          {source.path === null && source.dataset === null && <option value={LATER}>{t("bundles.later")}</option>}
          {file && <option value={FILE}>{t("bundles.otherFile", { file: file.name })}</option>}
          {datasets.map(({ id, name }) => <option key={id} value={`${DATASET}${id}`}>{t("bundles.dataset", { name })}</option>)}
        </select>
        <ChooseFileButton name={source.name} onClick={onAsk} />
      </div>
      {value === FILE && file && <p className={`${forms.hint} ${forms.path}`}>{file.path}</p>}
      {value === OWN && source.status === "found" && <p className={`${forms.hint} ${forms.path}`}>{source.path}</p>}
      {waits && <p id={`waits-${source.node}`} className={forms.hint}>{t("bundles.waits")}</p>}
    </div>
  );
}
