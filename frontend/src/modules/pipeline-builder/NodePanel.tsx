import { ArrowDown, ArrowUp, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { WorkflowCatalog, WorkflowDocument, WorkflowGraph, WorkflowNode } from "../../api/workflows";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import type { CanvasConnection, Selection } from "./Canvas";
import { portsOf, siblings, type GraphEdit } from "./graphAdapter";
import { issueText, kindText, portText, type NodeText } from "./nodeText";
import styles from "./PipelineBuilder.module.css";

interface NodePanelProps {
  document: WorkflowDocument;
  graph: WorkflowGraph;
  catalog: WorkflowCatalog;
  selection: Selection;
  datasets: string[];
  describe: (node: WorkflowNode) => NodeText;
  onEdit: (edit: GraphEdit) => void;
  /** ``replaces``: the connection the new one takes the place of. */
  onConnect: (connection: CanvasConnection, replaces?: string) => void;
  onRemove: () => void;
}

/** What is selected: its settings and connections, also the way to connect nodes without a pointer. */
export function NodePanel(props: NodePanelProps) {
  const { t } = useTranslation();
  const { document, selection, describe, onRemove } = props;
  const { nodes, edges } = document.definition;
  const chosen = nodes.filter((node) => selection.nodes.includes(node.id));
  const links = edges.filter((edge) => selection.edges.includes(edge.id));
  const total = chosen.length + links.length;
  if (!total) return null;

  const titleOf = (id: string) => {
    const node = nodes.find((item) => item.id === id);
    return node ? describe(node).title : id;
  };
  const heading = total > 1
    ? t("pipeline.selected", { count: total })
    : chosen.length
      ? describe(chosen[0]).title
      : t("pipeline.connectionOf", { from: titleOf(links[0].from.node), to: titleOf(links[0].to.node) });

  return (
    <section className={styles.panel} aria-label={t("pipeline.panel")}>
      <h2 className={styles.panelTitle}>{heading}</h2>
      {total === 1 && chosen.length === 1 && <Node {...props} node={chosen[0]} titleOf={titleOf} />}
      <button type="button" className={buttons.danger} onClick={onRemove}>
        <Trash2 size={14} aria-hidden="true" />
        {t("pipeline.remove")}
      </button>
    </section>
  );
}

function Node({
  node, titleOf, document, graph, catalog, datasets, describe, onEdit, onConnect,
}: NodePanelProps & { node: WorkflowNode; titleOf: (id: string) => string }) {
  const { t } = useTranslation();
  const text = describe(node);
  const ports = portsOf(document, node, graph, catalog);
  const issues = graph.issues.filter((issue) => issue.node_id === node.id);
  const parameters = (node.config.kwargs ?? {}) as Record<string, unknown>;
  // every other node that gives something
  const givers = document.definition.nodes
    .filter((item) => item.id !== node.id)
    .flatMap((item) => portsOf(document, item, graph, catalog).outputs.map((port) => ({ node: item.id, port: port.name })));
  const connect = (value: string, port: string, replaces?: string) => {
    const giver = givers.find((item) => `${item.node} ${item.port}` === value);
    if (giver) onConnect({ source: giver.node, sourcePort: giver.port, target: node.id, targetPort: port }, replaces);
    else if (replaces) onEdit({ type: "remove", nodes: [], edges: [replaces] });
  };
  const options = givers.map((item) => (
    <option key={`${item.node} ${item.port}`} value={`${item.node} ${item.port}`}>{titleOf(item.node)}</option>
  ));

  return (
    <>
      <p className={forms.hint}>{kindText(t, node.kind)}</p>
      {text.warning && <p className={styles.warning}>{text.warning}</p>}
      {node.kind === "source" && (
        <label className={forms.field}>
          <span className={forms.label}>{t("pipeline.dataset")}</span>
          <select
            className={forms.input}
            value={String(node.config.source ?? "")}
            onChange={(event) => onEdit({ type: "config", node: node.id, config: { ...node.config, source: event.target.value } })}
          >
            {!datasets.includes(String(node.config.source)) && (
              <option value={String(node.config.source ?? "")}>{text.title}</option>
            )}
            {datasets.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      )}
      {node.kind === "output" && (
        <label className={forms.field}>
          <span className={forms.label}>{t("pipeline.outputName")}</span>
          <input
            className={forms.input}
            value={String(node.config.name ?? "")}
            onChange={(event) => onEdit({ type: "config", node: node.id, config: { ...node.config, name: event.target.value } })}
          />
        </label>
      )}
      {ports.inputs.map((port) => {
        const connected = siblings(document, { node: node.id, port: port.name });
        // the usual single input needs no name
        const label = port.name === "input" ? t("pipeline.input")
          : port.name === "inputs" ? t("pipeline.inputs")
          : t("pipeline.inputFrom", { port: portText(t, port.name) });
        if (!port.variadic) {
          const current = connected[0];
          return (
            <label key={port.name} className={forms.field}>
              <span className={forms.label}>{label}</span>
              <select
                className={forms.input}
                value={current ? `${current.from.node} ${current.from.port}` : ""}
                onChange={(event) => connect(event.target.value, port.name, current?.id)}
              >
                <option value="">{t("pipeline.notConnected")}</option>
                {options}
              </select>
            </label>
          );
        }
        return (
          <div key={port.name} className={forms.field}>
            <span className={forms.label}>{label}</span>
            <ol className={styles.inputs}>
              {connected.map((edge, index) => {
                const name = titleOf(edge.from.node);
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
      {Object.keys(parameters).length > 0 && (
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
      {issues.length > 0 && (
        <ul className={styles.issues}>
          {issues.map((issue) => <li key={issue.code + issue.message}>{issueText(t, issue, document, describe)}</li>)}
        </ul>
      )}
    </>
  );
}
