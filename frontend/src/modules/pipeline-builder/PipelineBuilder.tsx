import { useQueryClient } from "@tanstack/react-query";
import { FilePlus2, FolderInput, FolderOutput, Trash2, TriangleAlert, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import type { ProjectState } from "../../api/types";
import {
  checkWorkflow, useWorkflowCatalog, workflowKey, type Workflow, type WorkflowNode,
} from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { Canvas, type CanvasConnection, type CanvasHandle, type Selection } from "./Canvas";
import { DeleteWorkflowDialog, ExportWorkflowDialog, ImportWorkflowDialog, NewWorkflowDialog } from "./Dialogs";
import { applyGraphEdit, newId, portsOf, positions, type Point } from "./graphAdapter";
import { NodePanel } from "./NodePanel";
import { issueText, nodeText } from "./nodeText";
import { Palette, type PaletteItem } from "./Palette";
import styles from "./PipelineBuilder.module.css";
import { openWorkflow, useWorkflowEditor, useWorkflowStore } from "./store";

const NOTHING: Selection = { nodes: [], edges: [] };
/** The room a node takes: one added where another is goes beside it. */
const NODE = { width: 220, height: 80, below: 140 };

/** The name of a new output: "result", or "result_2"... when it is taken. */
function outputName(nodes: WorkflowNode[]): string {
  const taken = new Set(nodes.filter((node) => node.kind === "output").map((node) => node.config.name));
  let name = "result";
  for (let number = 2; taken.has(name); number++) name = `result_${number}`;
  return name;
}

export function PipelineBuilder() {
  const project = useProject();
  if (!project.data) return null;
  return <Builder key={project.data.path} project={project.data} />;
}

type DialogKind = "new" | "import" | "export" | "delete" | null;

function Builder({ project }: { project: ProjectState }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const entries = project.manifest.workflows ?? [];
  const asked = useWorkflowStore((state) => state.open[project.path]);
  const current = entries.find((entry) => entry.id === asked) ?? entries[0] ?? null;
  const editor = useWorkflowEditor(project.path, current?.id ?? null);
  const catalog = useWorkflowCatalog();
  const operations = useOperations(i18n.resolvedLanguage ?? "en");
  const canvas = useRef<CanvasHandle>(null);
  const [selection, setSelection] = useState<Selection>(NOTHING);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [listing, setListing] = useState(false);

  const datasets = project.manifest.datasets.map((dataset) => dataset.name);
  const names = datasets.join("\n");
  const describe = useCallback(
    (node: WorkflowNode) => nodeText(t, node, operations.data ?? [], names ? names.split("\n") : []),
    [t, operations.data, names],
  );
  const { document, graph, edit, read } = editor;

  const select = (id: string | null) => {
    setSelection(NOTHING);
    setNotice(null);
    setListing(false);
    if (id) openWorkflow(project.path, id);
  };
  const added = (state: ProjectState & { workflow: Workflow }) => {
    client.setQueryData(workflowKey(project.path, state.workflow.id), state.workflow);
    setDialog(null);
    select(state.workflow.id);
  };

  /** A free place for a new node: under the selected one, else in the middle of what is shown. */
  const spot = (): Point => {
    const base = read();
    if (!base) return { x: 0, y: 0 };
    const at = positions(base);
    const under = selection.nodes.length === 1 ? at[selection.nodes[0]] : undefined;
    const center = canvas.current?.center() ?? { x: 0, y: 0 };
    const point = under ? { x: under.x, y: under.y + NODE.below } : { x: center.x - NODE.width / 2, y: center.y - NODE.height / 2 };
    const taken = Object.values(at);
    while (taken.some((other) => Math.abs(other.x - point.x) < NODE.width && Math.abs(other.y - point.y) < NODE.height)) {
      point.x += NODE.width + 40;
    }
    return point;
  };

  const add = (item: PaletteItem, position?: Point) => {
    const base = read();
    if (!base) return;
    const id = newId("n");
    const config = item.kind === "source" ? { source: item.name }
      : item.kind === "output" ? { name: outputName(base.definition.nodes) }
      : { operation: item.name, kwargs: {} };
    const at = position ?? spot();
    edit((doc) => applyGraphEdit(doc, { type: "addNode", id, kind: item.kind, config, position: at }));
    setSelection({ nodes: [id], edges: [] });
    setNotice(null);
  };

  /** A connection is made only when Core finds nothing wrong with it (a type, a port already taken, a cycle). */
  const connect = async (connection: CanvasConnection, replaces?: string) => {
    const base = read();
    if (!base || !graph || !catalog.data) return;
    const target = base.definition.nodes.find((node) => node.id === connection.target);
    if (!target) return;
    const port = portsOf(base, target, graph, catalog.data).inputs.find((item) => item.name === connection.targetPort);
    const id = newId("e");
    const change = (doc: typeof base) => {
      const there = (node: string) => doc.definition.nodes.some((item) => item.id === node);
      if (!there(connection.source) || !there(connection.target)) return doc;
      const free = replaces ? applyGraphEdit(doc, { type: "remove", nodes: [], edges: [replaces] }) : doc;
      return applyGraphEdit(free, { type: "connect", id, ...connection, ordered: Boolean(port?.variadic) });
    };
    const candidate = change(base);
    if (candidate === base) return;
    try {
      const checked = await checkWorkflow(candidate);
      const refused = checked.issues.find((issue) => issue.edge_id === id)
        ?? checked.issues.find((issue) => issue.code === "workflow_cycle"
          && !graph.issues.some((old) => old.code === issue.code && old.message === issue.message));
      if (refused) return setNotice(issueText(t, refused, candidate, describe));
      setNotice(null);
      edit(change);
    } catch (error) {
      setNotice(errorText(t, error));
    }
  };

  const remove = () => {
    edit((doc) => applyGraphEdit(doc, { type: "remove", ...selection }));
    setSelection(NOTHING);
  };

  const dialogs = (
    <>
      {dialog === "new" && <NewWorkflowDialog onAdded={added} onClose={() => setDialog(null)} />}
      {dialog === "import" && <ImportWorkflowDialog onAdded={added} onClose={() => setDialog(null)} />}
      {dialog === "export" && current && <ExportWorkflowDialog id={current.id} name={current.name} onClose={() => setDialog(null)} />}
      {dialog === "delete" && current && (
        <DeleteWorkflowDialog
          id={current.id}
          name={current.name}
          onRemoved={() => {
            setDialog(null);
            setSelection(NOTHING);
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
  const action = (kind: DialogKind, label: string, Icon: typeof FilePlus2, primary = false) => (
    <button type="button" className={primary ? buttons.primary : buttons.button} onClick={() => setDialog(kind)}>
      <Icon size={14} aria-hidden="true" />
      {label}
    </button>
  );

  if (!current) {
    return (
      <div className={styles.empty}>
        <h1>{t("pipeline.emptyTitle")}</h1>
        <p>{t("pipeline.emptyBody")}</p>
        <div className={styles.emptyActions}>
          {action("new", t("pipeline.new"), FilePlus2, true)}
          {action("import", t("pipeline.import"), FolderInput)}
        </div>
        {dialogs}
      </div>
    );
  }

  const issues = graph?.issues ?? [];
  const loading = editor.loading || catalog.isPending || operations.isPending;
  const failure = editor.loadError ?? catalog.error ?? operations.error;
  return (
    <div className={styles.builder}>
      <div className={styles.toolbar} role="toolbar" aria-label={t("pipeline.toolbar")}>
        <h1 className="visually-hidden">{t("modules.pipelineBuilder.title")}</h1>
        <select
          className={`${forms.input} ${styles.picker}`}
          aria-label={t("pipeline.workflow")}
          value={current.id}
          onChange={(event) => select(event.target.value)}
        >
          {entries.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        {action("new", t("pipeline.new"), FilePlus2)}
        {action("import", t("pipeline.import"), FolderInput)}
        {action("export", t("pipeline.export"), FolderOutput)}
        {action("delete", t("pipeline.delete"), Trash2)}
        {document && graph && (
          <button
            type="button"
            className={`${buttons.button} ${styles.problems}`}
            aria-expanded={listing}
            disabled={!issues.length}
            onClick={() => setListing((open) => !open)}
          >
            {issues.length > 0 && <TriangleAlert size={14} aria-hidden="true" />}
            {issues.length ? t("pipeline.problems", { count: issues.length }) : t("pipeline.noProblems")}
          </button>
        )}
      </div>
      {listing && document && issues.length > 0 && (
        <ul className={styles.problemList} aria-label={t("pipeline.problemList")}>
          {issues.map((issue, index) => (
            <li key={index}>
              <button
                type="button"
                className={styles.problem}
                onClick={() => setSelection(issue.node_id
                  ? { nodes: [issue.node_id], edges: [] }
                  : { nodes: [], edges: issue.edge_id ? [issue.edge_id] : [] })}
              >
                {issueText(t, issue, document, describe)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {editor.saveError ? (
        <div role="alert" className={styles.alert}>
          <span>{t("pipeline.notSaved", { message: errorText(t, editor.saveError) })}</span>
          <button type="button" className={buttons.button} onClick={() => void editor.retry()}>{t("pipeline.retry")}</button>
          <button type="button" className={buttons.button} onClick={editor.discard}>{t("pipeline.discard")}</button>
        </div>
      ) : null}
      {notice && (
        <div role="alert" className={styles.alert}>
          <span>{notice}</span>
          <button type="button" className={buttons.icon} aria-label={t("common.close")} onClick={() => setNotice(null)}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {failure ? (
        <p role="alert" className={styles.message}>{errorText(t, failure)}</p>
      ) : loading || !document || !graph || !catalog.data ? (
        <p role="status" className={styles.message}>{t("common.loading")}</p>
      ) : (
        <div className={styles.body}>
          <Palette catalog={catalog.data} operations={operations.data ?? []} datasets={datasets} onAdd={(item) => add(item)} />
          <Canvas
            key={current.id}
            ref={canvas}
            document={document}
            graph={graph}
            catalog={catalog.data}
            describe={describe}
            selection={selection}
            onSelection={setSelection}
            onEdit={(change) => edit((doc) => applyGraphEdit(doc, change))}
            onConnect={(connection) => void connect(connection)}
            onDropItem={(data, position) => add(JSON.parse(data) as PaletteItem, position)}
          />
          <NodePanel
            document={document}
            graph={graph}
            catalog={catalog.data}
            selection={selection}
            datasets={datasets}
            describe={describe}
            onEdit={(change) => edit((doc) => applyGraphEdit(doc, change))}
            onConnect={(connection, replaces) => void connect(connection, replaces)}
            onRemove={remove}
          />
        </div>
      )}
      {dialogs}
    </div>
  );
}
