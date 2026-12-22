/**
 * The graph on screen (React Flow). It draws the document it is given and reports each change as an edit of it; only
 * the positions of a drag under way and what the library measures live here.
 */
import "@xyflow/react/dist/base.css";

import {
  Handle, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type EdgeChangeset, type NodeChangeset, type NodeProps,
} from "@xyflow/react";
import { Focus, Maximize, TriangleAlert, ZoomIn, ZoomOut } from "lucide-react";
import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";

import type { WorkflowCatalog, WorkflowDocument, WorkflowGraph } from "../../api/workflows";
import buttons from "../../ui/buttons.module.css";
import styles from "./Canvas.module.css";
import { toFlow, type FlowNode, type FlowNodeData, type GraphEdit, type Point } from "./graphAdapter";
import { portText, type NodeText } from "./nodeText";

/** What a palette item carries while it is dragged. */
export const DRAG_TYPE = "application/x-databroom-node";

export interface Selection {
  nodes: string[];
  edges: string[];
}

export interface CanvasConnection {
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
}

export interface CanvasHandle {
  /** The middle of what the canvas shows, in the coordinates of the document. */
  center(): Point;
}

interface CanvasProps {
  document: WorkflowDocument;
  graph: WorkflowGraph;
  catalog: WorkflowCatalog;
  describe: (node: FlowNodeData["node"]) => NodeText;
  selection: Selection;
  onSelection: (change: (selection: Selection) => Selection) => void;
  onEdit: (edit: GraphEdit) => void;
  onConnect: (connection: CanvasConnection) => void;
  /** A palette item (what it carries) dropped at a place. */
  onDropItem: (data: string, position: Point) => void;
}

type StepNode = FlowNode & { data: FlowNodeData & { text: NodeText } };

function StepView({ data }: NodeProps<StepNode>) {
  const { t } = useTranslation();
  const { ports, text, issues } = data;
  const problem = issues.length > 0 || Boolean(text.warning);
  const place = (index: number, count: number): CSSProperties => ({ left: `${((index + 1) / (count + 1)) * 100}%` });
  return (
    <div className={problem ? `${styles.node} ${styles.problem}` : styles.node} data-kind={data.node.kind}>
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
      {ports.inputs.length > 1 && (
        <div className={styles.ports} aria-hidden="true">
          {ports.inputs.map((port) => <span key={port.name}>{portText(t, port.name)}</span>)}
        </div>
      )}
      <div className={styles.title}>
        <span className={styles.name}>{text.title}</span>
        {problem && <TriangleAlert size={14} aria-hidden="true" className={styles.warn} />}
      </div>
      <div className={styles.subtitle}>{text.subtitle}</div>
      {ports.outputs.map((port, index) => (
        <Handle
          key={port.name}
          id={port.name}
          type="source"
          position={Position.Bottom}
          style={place(index, ports.outputs.length)}
          className={styles.handle}
          role="img"
          aria-label={t("pipeline.outputHandle", { node: text.title })}
        />
      ))}
    </div>
  );
}

// React Flow keeps what it is given in its store and compares by reference: these never change
const NODE_TYPES = { step: StepView };
const FIT = { maxZoom: 1 };
const MINIMAP = { width: 140, height: 96 };
const notToItself = (connection: Connection | Edge) => connection.source !== connection.target;

/** ``handler`` as one function for as long as the component lives, calling the last one given. */
function useStable<A extends unknown[]>(handler: (...args: A) => void): (...args: A) => void {
  const last = useRef(handler);
  last.current = handler;
  return useCallback((...args: A) => last.current(...args), []);
}

const Flow = forwardRef<CanvasHandle, CanvasProps>(function Flow(
  { document, graph, catalog, describe, selection, onSelection, onEdit, onConnect, onDropItem }, ref,
) {
  const { t } = useTranslation();
  const flow = useReactFlow<StepNode, Edge>();
  const box = useRef<HTMLDivElement>(null);
  const derived = useMemo(() => {
    const { nodes, edges, viewport } = toFlow(document, graph, catalog);
    const described: StepNode[] = nodes.map((node) => {
      const text = describe(node.data.node);
      const problems = node.data.issues.length > 0 || Boolean(text.warning);
      return {
        ...node,
        ariaLabel: problems ? t("pipeline.nodeWithProblems", { name: text.title }) : text.title,
        data: { ...node.data, text },
      };
    });
    return { nodes: described, edges, viewport };
  }, [document, graph, catalog, describe, t]);
  const [initial] = useState(() => derived.viewport);
  const [nodes, setNodes] = useState<StepNode[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);

  useEffect(() => {
    setNodes((current) => {
      const before = new Map(current.map((node) => [node.id, node]));
      return derived.nodes.map((node) => {
        const old = before.get(node.id);
        return {
          ...old,
          ...node,
          selected: selection.nodes.includes(node.id),
          // a node being dragged stays under the pointer
          position: old?.dragging ? old.position : node.position,
        };
      });
    });
    setEdges(derived.edges.map((edge) => ({ ...edge, selected: selection.edges.includes(edge.id) })));
  }, [derived, selection]);

  useImperativeHandle(ref, () => ({
    center() {
      const area = box.current?.getBoundingClientRect();
      if (!area) return { x: 0, y: 0 };
      return flow.screenToFlowPosition({ x: area.x + area.width / 2, y: area.y + area.height / 2 });
    },
  }), [flow]);

  const selected = (changes: { id: string; selected: boolean }[], kind: keyof Selection) => {
    if (!changes.length) return;
    onSelection((current) => {
      if (changes.every((change) => current[kind].includes(change.id) === change.selected)) return current;
      const ids = new Set(current[kind]);
      for (const change of changes) {
        if (change.selected) ids.add(change.id);
        else ids.delete(change.id);
      }
      return { ...current, [kind]: [...ids] };
    });
  };

  const onNodesChange = useStable((changes: NodeChangeset<StepNode>) => {
    setNodes((current) => changes.applyTo(current));
    selected(changes.getByType("select"), "nodes");
    // the end of a drag, or a move with the arrow keys
    const moved = changes.getByType("position").filter((change) => change.dragging === false && change.position);
    if (moved.length) {
      onEdit({ type: "move", positions: Object.fromEntries(moved.map((change) => [change.id, change.position!])) });
    }
  });
  const onEdgesChange = useStable((changes: EdgeChangeset<Edge>) => {
    setEdges((current) => changes.applyTo(current));
    selected(changes.getByType("select"), "edges");
  });

  const keepViewport = () => onEdit({ type: "viewport", viewport: flow.getViewport() });
  /** Zoom and fit from the buttons: the viewport they leave is kept, as the one of the pointer is. */
  const view = (action: () => Promise<boolean>) => () => void action().then(keepViewport);

  const connected = useStable(({ source, sourceHandle, target, targetHandle }: Connection) =>
    onConnect({ source, sourcePort: sourceHandle ?? "", target, targetPort: targetHandle ?? "" }));
  const moveEnded = useStable((event: MouseEvent | TouchEvent | null) => {
    if (event) keepViewport();
  });
  const labels = useMemo(() => ({
    "node.a11yDescription.default": t("pipeline.a11yNode"),
    "node.a11yDescription.keyboardDisabled": t("pipeline.a11yNode"),
    "node.a11yDescription.ariaLiveMessage": ({ x, y }: { x: number; y: number }) =>
      t("pipeline.a11yMoved", { x: Math.round(x), y: Math.round(y) }),
    "edge.a11yDescription.default": t("pipeline.a11yEdge"),
    "minimap.ariaLabel": t("pipeline.minimap"),
    "handle.ariaLabel": t("pipeline.handle"),
  }), [t]);

  // Delete belongs to the canvas only: the library would listen to the whole page, dialogs and panels included
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Delete" && event.key !== "Backspace") return;
    if ((event.target as HTMLElement).closest("input, select, textarea")) return;
    if (!selection.nodes.length && !selection.edges.length) return;
    event.preventDefault();
    onEdit({ type: "remove", ...selection });
    onSelection(() => ({ nodes: [], edges: [] }));
    box.current?.focus(); // what had the focus is gone
  };

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (event: DragEvent) => {
    const data = event.dataTransfer.getData(DRAG_TYPE);
    if (!data) return;
    event.preventDefault();
    onDropItem(data, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  const tool = (label: string, Icon: typeof ZoomIn, onClick: () => void, disabled = false) => (
    <button type="button" className={buttons.icon} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon size={16} aria-hidden="true" />
    </button>
  );

  return (
    <div ref={box} tabIndex={-1} className={styles.canvas} onKeyDown={onKeyDown} onDragOver={onDragOver} onDrop={onDrop}>
      <ReactFlow<StepNode, Edge>
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={connected}
        isValidConnection={notToItself}
        onMoveEnd={moveEnded}
        deleteKeyCode={null}
        defaultViewport={initial}
        fitView={!initial}
        fitViewOptions={FIT}
        minZoom={0.2}
        maxZoom={2}
        ariaLabelConfig={labels}
      >
        <Panel position="top-right" className={styles.tools}>
          {tool(t("pipeline.zoomIn"), ZoomIn, view(() => flow.zoomIn()))}
          {tool(t("pipeline.zoomOut"), ZoomOut, view(() => flow.zoomOut()))}
          {tool(t("pipeline.fit"), Maximize, view(() => flow.fitView({ maxZoom: 1 })))}
          {tool(
            t("pipeline.center"), Focus,
            view(() => flow.fitView({ nodes: selection.nodes.map((id) => ({ id })), maxZoom: 1 })),
            !selection.nodes.length,
          )}
        </Panel>
        <MiniMap pannable zoomable ariaLabel={t("pipeline.minimap")} className={styles.minimap} style={MINIMAP} />
      </ReactFlow>
    </div>
  );
});

export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas(props, ref) {
  return (
    <ReactFlowProvider>
      <Flow {...props} ref={ref} />
    </ReactFlowProvider>
  );
});
