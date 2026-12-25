/** What the canvas draws for each thing of a workflow: a step, a group and a note. */
import { Handle, NodeResizer, Position, useUpdateNodeInternals, type NodeProps, type ResizeParams } from "@xyflow/react";
import {
  Camera, Check, ChevronDown, ChevronRight, MessageSquare, Pin, Radio, Repeat, SquareArrowOutDownRight, TriangleAlert, Variable,
} from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { ComponentState, SnapshotState, WorkflowNode } from "../../api/workflows";
import { Markdown } from "../../ui/Markdown";
import { Breakable } from "./Breakable";
import styles from "./Canvas.module.css";
import { caseOf, casesOf, DATUM, SWITCH, switchMode } from "./decisions";
import type { NodeInfo } from "./execution";
import {
  bindingsOf, GROUP_IN, GROUP_OUT, isFrozen, SIZE, stepWidth, VALUES_IN, type Box, type GroupFlowNode, type NoteFlowNode,
  type StepFlowNode,
} from "./graphAdapter";
import { MODE_ICONS } from "./modes";
import { NodeStatus } from "./NodeStatus";
import { FOR_EACH } from "./loops";
import { insideText, outputText, portText, type NodeText } from "./nodeText";

export type StepNode = StepFlowNode & { data: StepFlowNode["data"] & { text: NodeText; mark?: ComponentMark | null; values?: BoundText[] } };
/** A value of a node that comes from somewhere else, in words. */
export interface BoundText {
  target: string;
  text: string;
  warns: boolean;
}

export type AnyNode = StepNode | GroupFlowNode | NoteFlowNode;

export interface NodeActions {
  /** A group or a note was given the frame ``box``, in the coordinates it is drawn in. */
  resize(id: string, box: Box): void;
  collapse(id: string, collapsed: boolean): void;
  /** See the inside of a loop. */
  open(id: string): void;
}

export const Actions = createContext<NodeActions>({ resize: () => {}, collapse: () => {}, open: () => {} });

/** What is drawn inside one node, such as its quick fields. */
export interface QuickFields {
  node: string;
  content: ReactNode;
}

export const Quick = createContext<QuickFields | null>(null);

/** What each node is at. */
export const States = createContext<Record<string, NodeInfo>>({});

/** How the snapshots of the frozen nodes stand, when it is known. */
export const Snapshots = createContext<Record<string, SnapshotState>>({});

/** The key of the words for how a snapshot stands. */
export const snapshotMark = (state: SnapshotState | undefined) =>
  (state?.missing ? "missing" : state?.outdated ? "outdated" : "kept");

export type ComponentMark = "live" | "liveChanged" | "liveMissing" | "pinnedChanged";

/** What the canvas says of the version of a node; nothing of one that stays at the latest one, or has its own. */
export function componentMark(node: WorkflowNode, state: ComponentState | undefined): ComponentMark | null {
  if (!node.component) return null;
  const changed = state?.status === "changed";
  if (node.component.mode === "pinned") return changed ? "pinnedChanged" : null;
  return changed ? "liveChanged" : state && state.status !== "current" ? "liveMissing" : "live";
}

/** The version of a node, with an icon and words. */
function Version({ mark }: { mark: ComponentMark }) {
  const { t } = useTranslation();
  const Icon = mark === "pinnedChanged" ? Pin : Radio;
  return (
    <div className={styles.frozen} data-mark={mark === "live" ? "kept" : "outdated"}>
      <Icon size={12} aria-hidden="true" />
      {t(`pipeline.componentMark_${mark}`)}
    </div>
  );
}

/** A frozen node, with an icon and words. */
function Frozen({ id }: { id: string }) {
  const { t } = useTranslation();
  const mark = snapshotMark(useContext(Snapshots)[id]);
  return (
    <div className={styles.frozen} data-mark={mark}>
      <Camera size={12} aria-hidden="true" />
      {t(`pipeline.snapshot_${mark}`)}
    </div>
  );
}

function useResize(id: string) {
  const { resize } = useContext(Actions);
  return useCallback(
    (_: unknown, { x, y, width, height }: ResizeParams) => resize(id, { x, y, width, height }),
    [id, resize],
  );
}

/** The mode of a ``switch``, with its icon, and the conditions it asks in order. */
function Mode({ node }: { node: WorkflowNode }) {
  const { t } = useTranslation();
  const mode = switchMode(node);
  const Icon = MODE_ICONS[mode];
  return (
    <>
      <div className={styles.mode}>
        <Icon size={14} aria-hidden="true" />
        {t(`flow.mode_${mode}`)}
      </div>
      {mode === "conditions" && (
        <ol className={styles.conditions}>
          {casesOf(node).map((item) => {
            const condition = item.condition?.trim();
            return <li key={item.id} title={condition}><span>{condition || t("flow.noCondition")}</span></li>;
          })}
        </ol>
      )}
    </>
  );
}

/** What a loop goes over, and the way into it. */
function Loop({ node, text }: { node: WorkflowNode; text: NodeText }) {
  const { t } = useTranslation();
  const { open } = useContext(Actions);
  return (
    <>
      <div className={styles.mode}>
        <Repeat size={14} aria-hidden="true" />
        <span className={styles.over} title={text.subtitle}>{text.subtitle}</span>
      </div>
      <button
        type="button"
        className={`${styles.open} nodrag nopan`}
        aria-label={t("loops.openNamed", { name: text.title })}
        title={insideText(t, node)}
        onClick={(event) => {
          event.stopPropagation();
          open(node.id);
        }}
      >
        <SquareArrowOutDownRight size={12} aria-hidden="true" />
        {t("loops.open")}
      </button>
    </>
  );
}

/** The name of each output of a node that has several, over its handle, and which one was chosen. */
function Outputs({ data, chosen }: { data: StepNode["data"]; chosen: string | undefined }) {
  const { t } = useTranslation();
  const { node, ports: { outputs } } = data;
  return (
    <div className={styles.outputs} style={{ gridTemplateColumns: `repeat(${outputs.length}, minmax(0, 1fr))` }} aria-hidden="true">
      {outputs.map(({ name }) => {
        const text = outputText(t, node, name);
        // a condition is in the list of the node: here goes its number, and its name if it has one
        const item = node.kind === SWITCH && switchMode(node) === "conditions" ? caseOf(node, name) : undefined;
        const number = item ? casesOf(node).indexOf(item) + 1 : null;
        const shown = number === null ? text : item!.label?.trim() ? `${number}. ${item!.label.trim()}` : String(number);
        return (
          <span key={name} className={styles.output} data-chosen={name === chosen || undefined} title={text}>
            {name === chosen && <Check size={12} />}
            <span>{shown}</span>
          </span>
        );
      })}
    </div>
  );
}

export function StepView({ id, data }: NodeProps<StepNode>) {
  const { t } = useTranslation();
  const { ports, text, issues, comment, mark, values = [] } = data;
  const quick = useContext(Quick);
  const state = useContext(States)[data.node.id];
  const problem = issues.length > 0 || Boolean(text.warning);
  const several = ports.outputs.length > 1;
  const place = (index: number, count: number): CSSProperties => ({ left: `${((index + 1) / (count + 1)) * 100}%` });
  // the library measures the handles when the size changes: other outputs, or in another order, may leave it as it was
  const update = useUpdateNodeInternals();
  const drawn = [...ports.inputs.map((port) => `in ${port.name}`), ...ports.outputs.map((port) => `out ${port.name}`)].join("\n");
  const measured = useRef(drawn);
  useEffect(() => {
    if (measured.current === drawn) return;
    measured.current = drawn;
    update(id);
  }, [drawn, id, update]);
  return (
    <div
      className={problem ? `${styles.node} ${styles.problem}` : styles.node}
      data-kind={data.node.kind}
      data-mode={data.node.kind === SWITCH ? switchMode(data.node) : undefined}
      style={{ width: stepWidth(data.node) }}
    >
      {ports.inputs.map((port, index) => (
        <Handle
          key={port.name}
          id={port.name}
          type="target"
          position={Position.Top}
          style={place(index, ports.inputs.length)}
          className={styles.handle}
          role="img"
          aria-label={t("pipeline.inputHandle", { port: portText(t, port.name), node: text.title })}
        />
      ))}
      {bindingsOf(data.node).some(([, source]) => "node" in source) && (
        <Handle id={VALUES_IN} type="target" position={Position.Right} className={styles.handle} isConnectable={false} />
      )}
      {ports.inputs.length > 1 && (
        <div className={styles.ports} aria-hidden="true">
          {ports.inputs.map((port) => <span key={port.name}>{portText(t, port.name)}</span>)}
        </div>
      )}
      <div className={styles.title}>
        <span className={styles.name}><Breakable text={text.title} /></span>
        {problem && <TriangleAlert size={14} aria-hidden="true" className={styles.warn} />}
        {comment && <span className={styles.comment} title={comment}><MessageSquare size={14} aria-hidden="true" /></span>}
      </div>
      {data.node.kind === SWITCH ? <Mode node={data.node} /> : data.node.kind === FOR_EACH ? <Loop node={data.node} text={text} />
        : <div className={styles.subtitle}>{text.subtitle}</div>}
      {data.node.kind === SWITCH && switchMode(data.node) === "value" && !data.node.bindings?.[DATUM] && (
        <div className={styles.frozen} data-mark="missing">
          <Variable size={12} aria-hidden="true" />
          {t("flow.datumMissing")}
        </div>
      )}
      {values.map(({ target, text: from, warns }) => (
        <div key={target} className={styles.frozen} data-mark={warns ? "outdated" : "kept"}>
          <Variable size={12} aria-hidden="true" />
          <span className={styles.value}>{target} ← {from}</span>
        </div>
      ))}
      {mark && <Version mark={mark} />}
      {isFrozen(data.node) && <Frozen id={data.node.id} />}
      {state && <NodeStatus info={state} />}
      {quick?.node === data.node.id && <div className={`${styles.quick} nodrag nopan nowheel`}>{quick.content}</div>}
      {several && <Outputs data={data} chosen={state?.run?.stale ? undefined : state?.run?.decision?.port} />}
      {ports.outputs.map((port, index) => (
        <Handle
          key={port.name}
          id={port.name}
          type="source"
          position={Position.Bottom}
          // under its name, which has a column of its own
          style={{ left: `${((index + 0.5) / ports.outputs.length) * 100}%` }}
          className={styles.handle}
          role="img"
          aria-label={several ? t("pipeline.outputHandleOf", { port: outputText(t, data.node, port.name), node: text.title })
            : t("pipeline.outputHandle", { node: text.title })}
        />
      ))}
    </div>
  );
}

export function GroupView({ id, data, selected }: NodeProps<GroupFlowNode>) {
  const { t } = useTranslation();
  const { collapse } = useContext(Actions);
  const resized = useResize(id);
  const { group, members } = data;
  const collapsed = Boolean(group.collapsed);
  const name = group.label || t("pipeline.group");
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <>
      <NodeResizer
        isVisible={selected && !collapsed}
        minWidth={SIZE.groupMin.width}
        minHeight={SIZE.groupMin.height}
        onResizeEnd={resized}
      />
      <div className={styles.group} data-color={group.color} data-collapsed={collapsed}>
        {collapsed && <Handle id={GROUP_IN} type="target" position={Position.Top} className={styles.handle} isConnectable={false} />}
        <div className={styles.groupLabel}>
          <button
            type="button"
            className={`${styles.toggle} nodrag nopan`}
            aria-expanded={!collapsed}
            aria-label={t(collapsed ? "pipeline.expandGroup" : "pipeline.collapseGroup", { name })}
            onClick={(event) => {
              event.stopPropagation();
              collapse(id, !collapsed);
            }}
          >
            <Chevron size={14} aria-hidden="true" />
          </button>
          <span className={styles.groupName} title={name}>{name}</span>
          {collapsed && <span className={styles.count}>{t("pipeline.items", { count: members })}</span>}
        </div>
        {collapsed && <Handle id={GROUP_OUT} type="source" position={Position.Bottom} className={styles.handle} isConnectable={false} />}
      </div>
    </>
  );
}

export function NoteView({ id, data, selected }: NodeProps<NoteFlowNode>) {
  const { t } = useTranslation();
  const resized = useResize(id);
  const { annotation } = data;
  const markdown = annotation.type === "markdown";
  return (
    <>
      <NodeResizer isVisible={selected} minWidth={SIZE.noteMin.width} minHeight={SIZE.noteMin.height} onResizeEnd={resized} />
      {/* a long text scrolls instead of zooming, once it is selected */}
      <div className={selected ? `${styles.note} nowheel` : styles.note} data-color={annotation.color} data-type={annotation.type}>
        {!annotation.text ? <p className={styles.emptyNote}>{t(markdown ? "pipeline.emptyMarkdown" : "pipeline.emptyNote")}</p>
          : markdown ? <Markdown text={annotation.text} />
          : <p>{annotation.text}</p>}
      </div>
    </>
  );
}
