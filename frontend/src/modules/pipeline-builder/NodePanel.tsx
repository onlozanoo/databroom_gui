import { ArrowDown, ArrowUp, Copy, CopyPlus, Group, ListOrdered, PanelRightClose, PanelRightOpen, Trash2, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { DatasetEntry, Operation } from "../../api/types";
import type {
  NodeEngine, NodeInputs, WorkflowCatalog, WorkflowDocument, WorkflowEdge, WorkflowGraph, WorkflowNode,
} from "../../api/workflows";
import { ReviewButton } from "../../code/ReviewDialog";
import { rem } from "../../theme/scale";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { Breakable } from "./Breakable";
import type { CanvasConnection, Selection } from "./Canvas";
import { NodeComponentField, type AskVersion, type Follow } from "./Components";
import { NodeEngineField } from "./Engines";
import { AssertSettings } from "./AssertSettings";
import { NameValues, type NodeValues } from "./Bindings";
import { BranchSettings } from "./Branches";
import { IfSettings, SwitchSettings } from "./DecisionSettings";
import { ASSERT, CHOOSING, IF, LOOKING, PASSING, PLAIN, SELECT, SWITCH } from "./decisions";
import { FailureSettings } from "./Failure";
import { NodeCacheField } from "./Resources";
import { InspectorResizer } from "./InspectorResizer";
import { useInspector } from "./inspectorSize";
import { annotationsOf, commentOf, FALLBACK, groupsOf, notesOf, portsOf, siblings, VALUE, valueLinks, type GraphEdit } from "./graphAdapter";
import { Comment, GroupChoice, GroupSettings, NoteSettings } from "./ItemPanel";
import { COLLECTION, FOR_EACH, givesOneTable, isCollectionType, LOOP_INPUT, NAMED, SHOW } from "./loops";
import { CollectionSettings, LoopInputSettings, LoopSettings, ShapeSettings, ShowSettings } from "./LoopSettings";
import { parametersOf } from "./nodeForm";
import { issueText, kindText, outputText, ownFile, portText, type NodeText } from "./nodeText";
import { PanelParameters, type NodeForm } from "./Parameters";
import { NodeDatasets } from "./Published";
import styles from "./PipelineBuilder.module.css";
import { NodeSnapshotField, SourceState, type Freezing } from "./Snapshots";
import { SourceFile } from "./SourceFile";
import { StepList } from "./StepList";
import { TextField } from "../../ui/TextField";
import { HelpLink } from "../../wiki/HelpLink";
import { nodeTopic } from "./topics";
import { ValueSettings } from "./ValueSettings";

interface NodePanelProps {
  /** The fields of the selected node, when its operation has them. */
  form: NodeForm | null;
  /** The loop whose inside is on screen. */
  inside: WorkflowNode | null;
  /** See the inside of a loop. */
  onOpen: (loop: string) => void;
  /** The engine set for each node. */
  engines: Record<string, NodeEngine>;
  /** What reaches the selected node, when it is known. */
  reaching: NodeInputs | undefined;
  document: WorkflowDocument;
  graph: WorkflowGraph;
  catalog: WorkflowCatalog;
  operations: Operation[];
  selection: Selection;
  datasets: DatasetEntry[];
  /** The id of the workflow. */
  workflow: string;
  /** What the values of the selected node can be. */
  values: NodeValues | null;
  /** Freezing the selected node. */
  freezing: Freezing;
  onFollow: Follow;
  onAskVersion: AskVersion;
  describe: (node: WorkflowNode) => NodeText;
  onEdit: (edit: GraphEdit) => void;
  /** ``replaces``: the connection the new one takes the place of. */
  onConnect: (connection: CanvasConnection, replaces?: string) => void;
  onRemove: () => void;
  onGroup: () => void;
  /** Put the selected steps, or those of the selected group, in one node. */
  onCollapse: () => void;
  onCopy: () => void;
  onDuplicate: () => void;
}

/** What is selected: its settings and connections, also the way to connect and arrange without a pointer. */
export function NodePanel(props: NodePanelProps) {
  const { t } = useTranslation();
  const { width, collapsed, set } = useInspector();
  const panel = useRef<HTMLElement>(null);
  const selected = [...props.selection.nodes, ...props.selection.edges].join(" ");
  // the settings of something else are read from their start
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [selected]);
  const { document, selection, describe, onEdit, onRemove, onGroup, onCollapse, onCopy, onDuplicate } = props;
  const { nodes, edges } = document.definition;
  const chosen = nodes.filter((node) => selection.nodes.includes(node.id));
  const notes = notesOf(document).filter((note) => selection.nodes.includes(note.id));
  const groups = groupsOf(document).filter((group) => selection.nodes.includes(group.id));
  const links = [...edges, ...valueLinks(document)].filter((edge) => selection.edges.includes(edge.id));
  const things = chosen.length + notes.length + groups.length;
  const total = things + links.length;
  if (!total) return null;

  const titleOf = (id: string) => {
    const node = nodes.find((item) => item.id === id);
    return node ? describe(node).title : id;
  };
  /** What a connection comes from: with the name of the output, when there are several. */
  const giverOf = (from: WorkflowEdge["from"]) => {
    const node = nodes.find((item) => item.id === from.node);
    return node && portsOf(document, node, props.graph, props.catalog).outputs.length > 1
      ? t("flow.outputOf", { name: titleOf(node.id), port: outputText(t, node, from.port) }) : titleOf(from.node);
  };
  const itemName = (id: string) => {
    const note = annotationsOf(document).find((item) => item.id === id);
    if (!note) return titleOf(id);
    const first = note.text?.split("\n")[0] ?? "";
    const words = note.type === "markdown" ? first.replace(/^[\s#>*+-]+/, "") : first;
    return words || t(note.type === "markdown" ? "pipeline.markdown" : "pipeline.note");
  };
  const heading = total > 1
    ? t("pipeline.selected", { count: total })
    : chosen.length
      ? describe(chosen[0]).title
      : groups.length
        ? groups[0].label || t("pipeline.group")
        : notes.length
          ? itemName(notes[0].id)
          : t("pipeline.connectionOf", { from: giverOf(links[0].from), to: titleOf(links[0].to.node) });
  const topic = chosen.length ? nodeTopic(chosen[0]) : groups.length ? "node.group" : notes.length ? `node.${notes[0].type}` : "connection";
  const inside = new Set([...selection.nodes, ...groups.flatMap((group) => group.nodes ?? [])]);
  const steps = nodes.filter((node) => inside.has(node.id) && node.kind !== "source" && node.kind !== FOR_EACH && !PLAIN.has(node.kind));
  const button = (label: string, Icon: typeof Copy, onClick: () => void) => (
    <button type="button" className={buttons.button} onClick={onClick}>
      <Icon size={14} aria-hidden="true" />
      {label}
    </button>
  );

  const toggle = (
    <button
      type="button"
      className={buttons.icon}
      aria-label={t(collapsed ? "pipeline.showPanel" : "pipeline.hidePanel")}
      title={t(collapsed ? "pipeline.showPanel" : "pipeline.hidePanel")}
      aria-expanded={!collapsed}
      onClick={() => set({ collapsed: !collapsed })}
    >
      {collapsed ? <PanelRightOpen size={16} aria-hidden="true" /> : <PanelRightClose size={16} aria-hidden="true" />}
    </button>
  );
  if (collapsed) return <section className={styles.rail} aria-label={t("pipeline.panel")}>{toggle}</section>;

  return (
    <div className={styles.dock}>
      <InspectorResizer />
      <section ref={panel} className={styles.panel} style={{ width: rem(width) }} aria-label={t("pipeline.panel")}>
        <div className={styles.panelHeader}>
          <h2 className={styles.panelTitle}><Breakable text={heading} /></h2>
          {total === 1 && <HelpLink topic={topic} about={heading} />}
          {toggle}
        </div>
        {total === 1 && chosen.length === 1 && <Node {...props} node={chosen[0]} titleOf={titleOf} giverOf={giverOf} />}
        {total === 1 && notes.length === 1 && <NoteSettings document={document} note={notes[0]} onEdit={onEdit} />}
        {total === 1 && groups.length === 1 && (
          <GroupSettings document={document} group={groups[0]} onEdit={onEdit} describe={itemName} />
        )}
        <div className={styles.actions}>
          {things > 0 && !groups.length && button(t("pipeline.groupSelection"), Group, onGroup)}
          {steps.length > 0 && (steps.length > 1 || groups.length > 0)
            && button(t("pipeline.toSubpipeline"), ListOrdered, onCollapse)}
          {things > 0 && button(t("pipeline.duplicate"), CopyPlus, onDuplicate)}
          {things > 0 && button(t("pipeline.copy"), Copy, onCopy)}
          <button type="button" className={buttons.danger} onClick={onRemove}>
            <Trash2 size={14} aria-hidden="true" />
            {groups.length === total ? t("pipeline.ungroup") : t("pipeline.remove")}
          </button>
        </div>
      </section>
    </div>
  );
}

function Node({
  node, titleOf, giverOf, form, values, inside, onOpen, engines, reaching, document, graph, catalog, operations, datasets, workflow, freezing,
  onFollow, onAskVersion, describe, onEdit, onConnect,
}: NodePanelProps & { node: WorkflowNode; titleOf: (id: string) => string; giverOf: (from: WorkflowEdge["from"]) => string }) {
  const { t } = useTranslation();
  const text = describe(node);
  const ports = portsOf(document, node, graph, catalog);
  const issues = graph.issues.filter((issue) => issue.node_id === node.id);
  const parameters = parametersOf(node);
  const untrusted = graph.untrusted.filter((item) => item.node_id === node.id);
  const dataset = node.kind === "source" ? datasets.find((item) => item.name === node.config.source) : undefined;
  // every other node that gives something
  const givers = document.definition.nodes
    // neither a value nor what a loop gathers goes through a connection
    .filter((item) => item.id !== node.id && item.kind !== VALUE)
    .flatMap((item) => portsOf(document, item, graph, catalog).outputs.filter((port) => !isCollectionType(port.type))
      .map((port) => ({ node: item.id, port: port.name })));
  const connect = (value: string, port: string, replaces?: string) => {
    const giver = givers.find((item) => `${item.node} ${item.port}` === value);
    if (giver) onConnect({ source: giver.node, sourcePort: giver.port, target: node.id, targetPort: port }, replaces);
    else if (replaces) onEdit({ type: "remove", nodes: [], edges: [replaces] });
  };
  const options = givers.map((item) => (
    <option key={`${item.node} ${item.port}`} value={`${item.node} ${item.port}`}>{giverOf(item)}</option>
  ));

  const single = (port: string, label: string) => {
    const current = siblings(document, { node: node.id, port })[0];
    return (
      <label key={port} className={forms.field}>
        <span className={forms.label}>{label}</span>
        <select
          className={forms.input}
          value={current ? `${current.from.node} ${current.from.port}` : ""}
          onChange={(event) => connect(event.target.value, port, current?.id)}
        >
          <option value="">{t("pipeline.notConnected")}</option>
          {options}
        </select>
      </label>
    );
  };

  return (
    <>
      <p className={forms.hint}>{kindText(t, node.kind)}</p>
      {text.warning && <p className={styles.warning}>{text.warning}</p>}
      {untrusted.length > 0 && (
        <div className={styles.review}>
          <ReviewButton error={{ code: "untrusted_code", details: { functions: untrusted } }} />
        </div>
      )}
      {node.kind !== "source" && !NAMED.has(node.kind) && (
        <TextField
          key={`label ${node.id}`}
          label={t("pipeline.label")}
          value={String(node.label ?? "")}
          onCommit={(label) => onEdit({ type: "rename", node: node.id, label })}
        />
      )}
      {(node.kind === "subpipeline" || node.kind === "custom") && (
        <NodeComponentField
          key={`component ${node.id}`}
          node={node}
          state={graph.components?.[node.id]}
          document={document}
          operations={operations}
          describe={describe}
          onFollow={onFollow}
          onAsk={onAskVersion}
        />
      )}
      {node.kind === "source" && (
        <label className={forms.field}>
          <span className={forms.label}>{t("pipeline.dataset")}</span>
          <select
            className={forms.input}
            value={String(node.config.source ?? "")}
            onChange={(event) => onEdit({ type: "source", node: node.id, source: event.target.value })}
          >
            {!dataset && (
              <option value={String(node.config.source ?? "")}>
                {ownFile(node) ? t("pipeline.ownFileOf", { name: text.title }) : text.title}
              </option>
            )}
            {datasets.map(({ id, name }) => <option key={id} value={name}>{name}</option>)}
          </select>
        </label>
      )}
      {node.kind === "source" && !dataset && (
        <SourceFile key={`file ${node.id}`} node={node} onChoose={(path, fileType) => onEdit({ type: "file", node: node.id, path, fileType })} />
      )}
      {dataset && (
        <SourceState node={node} dataset={dataset} onChange={(config) => onEdit({ type: "config", node: node.id, config })} />
      )}
      {NAMED.has(node.kind) && (
        <TextField
          key={node.id}
          label={t(node.kind === COLLECTION ? "loops.collectionName" : "pipeline.outputName")}
          value={String(node.config.name ?? "")}
          onCommit={(name) => onEdit({ type: "config", node: node.id, config: { ...node.config, name } })}
        />
      )}
      {values && inside && node.kind === LOOP_INPUT && <LoopInputSettings values={values} loop={inside} />}
      {ports.inputs.filter((port) => port.name !== FALLBACK).map((port) => {
        // the usual single input needs no name
        const label = port.name === "input" ? t("pipeline.input")
          : port.name === "inputs" ? t("pipeline.inputs")
          : t("pipeline.inputFrom", { port: portText(t, port.name) });
        if (!port.variadic) return single(port.name, label);
        const connected = siblings(document, { node: node.id, port: port.name });
        return (
          <div key={port.name} className={forms.field}>
            <span className={forms.label}>{label}</span>
            <ol className={styles.inputs}>
              {connected.map((edge, index) => {
                const name = giverOf(edge.from);
                const move = (by: 1 | -1, labelKey: string, Icon: typeof ArrowUp) => (
                  <button
                    type="button"
                    className={buttons.icon}
                    aria-label={t(labelKey, { name })}
                    disabled={index + by < 0 || index + by >= connected.length}
                    onClick={() => onEdit({ type: "reorder", edge: edge.id, by })}
                  >
                    <Icon size={14} aria-hidden="true" />
                  </button>
                );
                return (
                  <li key={edge.id}>
                    <span className={styles.inputName}>{name}</span>
                    {move(-1, "pipeline.moveUp", ArrowUp)}
                    {move(1, "pipeline.moveDown", ArrowDown)}
                    <button
                      type="button"
                      className={buttons.icon}
                      aria-label={t("pipeline.disconnect", { name })}
                      onClick={() => onEdit({ type: "remove", nodes: [], edges: [edge.id] })}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ol>
            <select
              className={forms.input}
              aria-label={t("pipeline.addInput")}
              value=""
              onChange={(event) => connect(event.target.value, port.name)}
            >
              <option value="">{t("pipeline.addInput")}</option>
              {options}
            </select>
          </div>
        );
      })}
      {node.kind === VALUE && (
        <ValueSettings
          node={node}
          catalog={catalog}
          inputs={reaching?.inputs ?? []}
          onChange={(config) => onEdit({ type: "config", node: node.id, config })}
        />
      )}
      {form && <PanelParameters form={form} title={text.title} topic={nodeTopic(node)} />}
      {values && node.kind === IF && <IfSettings values={values} />}
      {values && node.kind === SWITCH && <SwitchSettings values={values} notices={graph.notices} />}
      {values && (node.kind === SELECT || (node.kind === "combine" && node.config.operation === "concat")) && (
        <BranchSettings key={`branches ${node.id}`} values={values} />
      )}
      {values && node.kind === ASSERT && (
        <AssertSettings values={values} types={catalog.nodes.find((item) => item.kind === ASSERT)?.checks} />
      )}
      {values && node.kind === FOR_EACH && (
        <LoopSettings key={`loop ${node.id}`} values={values} catalog={catalog} onOpen={() => onOpen(node.id)} />
      )}
      {values && node.kind === COLLECTION && <CollectionSettings key={`collection ${node.id}`} values={values} />}
      {values && inside && node.kind === "output" && <ShapeSettings key={`shape ${node.id}`} values={values} />}
      {values && node.kind === SHOW && <ShowSettings key={`show ${node.id}`} values={values} catalog={catalog} />}
      {values && !LOOKING.has(node.kind) && node.kind !== COLLECTION && <NameValues key={`names ${node.id}`} values={values} />}
      {!form && Object.keys(parameters).length > 0 && (
        <div className={forms.field}>
          <span className={forms.label}>{t("pipeline.parameters")}</span>
          <dl className={styles.parameters}>
            {Object.entries(parameters).map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {!inside && <NodeDatasets workflow={workflow} node={node.id} reads={dataset} datasets={datasets} />}
      {!inside && !PLAIN.has(node.kind) && !LOOKING.has(node.kind) && (
        <NodeSnapshotField
          node={node}
          freezing={node.kind === FOR_EACH && !givesOneTable(document, node) ? { ...freezing, never: t("loops.notFrozen") } : freezing}
          onRelease={() => onEdit({ type: "snapshot", node: node.id, snapshot: undefined })}
        />
      )}
      {!PLAIN.has(node.kind) && !PASSING.has(node.kind) && (
        <NodeEngineField
          node={node}
          set={engines[node.id]}
          reaching={reaching}
          titleOf={titleOf}
          onChange={(config) => onEdit({ type: "config", node: node.id, config })}
        />
      )}
      {!PLAIN.has(node.kind) && !CHOOSING.has(node.kind) && node.kind !== FOR_EACH && (
        <FailureSettings
          node={node}
          final={node.kind === ASSERT}
          inputs={ports.inputs.filter((port) => port.name !== FALLBACK).length}
          onChange={(change) => onEdit({ type: "onError", node: node.id, change })}
          alternative={single(FALLBACK, t("pipeline.fallbackFrom"))}
        />
      )}
      {!PLAIN.has(node.kind) && !CHOOSING.has(node.kind) && (
        <NodeCacheField
          node={node}
          document={document}
          onChange={(policy) => onEdit({ type: "cache", node: node.id, policy })}
        />
      )}
      {node.kind === "subpipeline" && <StepList node={node} operations={operations} />}
      {issues.length > 0 && (
        <ul className={styles.issues}>
          {issues.map((issue) => <li key={issue.code + issue.message}>{issueText(t, issue, document, describe)}</li>)}
        </ul>
      )}
      <Comment document={document} node={node.id} text={commentOf(document, node.id)} onEdit={onEdit} />
      <GroupChoice document={document} id={node.id} onEdit={onEdit} />
    </>
  );
}
