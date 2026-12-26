/**
 * The graph on screen (React Flow). It draws the document it is given and reports each change as an edit of it; only
 * the positions of a drag under way and what the library measures live here.
 */
import "@xyflow/react/dist/base.css";

import {
  MiniMap, Panel, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type EdgeChangeset, type NodeChangeset,
} from "@xyflow/react";
import { Focus, Maximize, ZoomIn, ZoomOut } from "lucide-react";
import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type DragEvent, type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useTranslation } from "react-i18next";

import type { SnapshotState, WorkflowCatalog, WorkflowDocument, WorkflowGraph, WorkflowNode } from "../../api/workflows";
import buttons from "../../ui/buttons.module.css";
import styles from "./Canvas.module.css";
import {
  Actions, componentMark, GroupView, NoteView, Quick, Snapshots, States, StepView, type AnyNode, type NodeActions,
  type QuickFields,
} from "./CanvasNodes";
import { CanvasMenu, insertsAt } from "./CanvasMenu";
import { DATUM, SWITCH, switchMode } from "./decisions";
import type { NodeInfo } from "./execution";
import type { Family, PaletteItem } from "./families";
import { sourceText } from "./Bindings";
import { bindingsOf, isFrozen, toFlow, type Box, type GraphEdit, type Point } from "./graphAdapter";
import { FOR_EACH } from "./loops";
import type { NodeText } from "./nodeText";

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
  /** By node id, how tall the nodes are drawn. */
  heights(): Record<string, number>;
  /** The middle of what the canvas shows, in the coordinates of the document. */
  center(): Point;
  /** Bring what was just added into view, once it is drawn, moving the canvas as little as it takes. */
  reveal(ids: string[]): void;
  focus(): void;
}

interface CanvasProps {
  document: WorkflowDocument;
  graph: WorkflowGraph;
  catalog: WorkflowCatalog;
  describe: (node: WorkflowNode) => NodeText;
  selection: Selection;
  /** What each node is at. */
  states: Record<string, NodeInfo>;
  /** How the snapshots of the frozen nodes stand. */
  snapshots: Record<string, SnapshotState>;
  /** Fields drawn inside a node. */
  quick: QuickFields | null;
  onSelection: (change: (selection: Selection) => Selection) => void;
  onEdit: (edit: GraphEdit) => void;
  onConnect: (connection: CanvasConnection) => void;
  /** See the inside of a loop. */
  onOpen: (loop: string) => void;
  /** What the context menu offers to insert. */
  families: Family[];
  /** An item dropped at a place, or picked in the context menu opened there. */
  onAddItem: (item: PaletteItem, position: Point) => void;
}

// React Flow keeps what it is given in its store and compares by reference: these never change
const NODE_TYPES = { step: StepView, group: GroupView, note: NoteView };
const FIT = { maxZoom: 1 };
const MINIMAP = { width: 140, height: 96 };
/** What is left between something brought into view and the edge of the canvas, in pixels of the screen. */
const EDGE = 24;
/** How far to move what goes from ``start`` to ``end`` for it to be between ``EDGE`` and ``size``; what does not fit, from its start. */
const shift = (start: number, end: number, size: number) =>
  start < EDGE || end - start > size - 2 * EDGE ? EDGE - start : Math.min(0, size - EDGE - end);
const miniColor = (node: AnyNode) => (node.type === "group" ? "var(--line)" : "var(--muted)");
const notToItself = (connection: Connection | Edge) => connection.source !== connection.target;

/** ``handler`` as one function for as long as the component lives, calling the last one given. */
function useStable<A extends unknown[]>(handler: (...args: A) => void): (...args: A) => void {
  const last = useRef(handler);
  last.current = handler;
  return useCallback((...args: A) => last.current(...args), []);
}

const Flow = forwardRef<CanvasHandle, CanvasProps>(function Flow(
  {
    document, graph, catalog, describe, selection, states, snapshots, quick, families, onSelection, onEdit, onConnect, onOpen, onAddItem,
  }, ref,
) {
  const { t } = useTranslation();
  const flow = useReactFlow<AnyNode, Edge>();
  const box = useRef<HTMLDivElement>(null);
  /** What was added and is still to be brought into view. */
  const added = useRef<string[]>([]);
  const derived = useMemo(() => {
    const { nodes, edges, viewport } = toFlow(document, graph, catalog);
    const described = nodes.map((node): AnyNode => {
      if (node.type === "group") {
        return { ...node, ariaLabel: t("pipeline.groupNamed", { name: node.data.group.label || t("pipeline.group") }) };
      }
      if (node.type === "note") {
        const { type, text } = node.data.annotation;
        const kind = t(type === "markdown" ? "pipeline.markdown" : "pipeline.note");
        return { ...node, ariaLabel: text ? `${kind}: ${text.slice(0, 80)}` : kind };
      }
      const text = describe(node.data.node);
      const problems = node.data.issues.length > 0 || Boolean(text.warning);
      let label = problems ? t("pipeline.nodeWithProblems", { name: text.title }) : text.title;
      if (isFrozen(node.data.node)) label = t("pipeline.nodeWithSnapshot", { name: label });
      const mark = componentMark(node.data.node, graph.components?.[node.id]);
      if (mark) label = t("pipeline.nodeWithMark", { name: label, mark: t(`pipeline.componentMark_${mark}`) });
      const mode = node.data.node.kind === SWITCH ? switchMode(node.data.node) : null;
      if (mode) label = t("pipeline.nodeWithMark", { name: label, mark: t(`flow.mode_${mode}`) });
      const values = bindingsOf(node.data.node).map(([target, source]) => ({
        target: mode === "value" && target === DATUM ? t("flow.datum") : target,
        ...sourceText(t, { document, worth: graph.parameters ?? [], describe }, source),
      }));
      if (values.length) {
        label = t("pipeline.nodeWithValues", { name: label, values: values.map((item) => `${item.target} ← ${item.text}`).join("; ") });
      }
      if (node.data.comment) label = t("pipeline.nodeWithComment", { name: label });
      return { ...node, ariaLabel: label, data: { ...node.data, text, mark, values } };
    });
    return { nodes: described, edges, viewport };
  }, [document, graph, catalog, describe, t]);
  const [initial] = useState(() => derived.viewport);
  const [nodes, setNodes] = useState<AnyNode[]>([]);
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
          parentId: node.parentId,
          hidden: node.hidden,
          // a node being dragged stays under the pointer
          position: old?.dragging ? old.position : node.position,
        } as AnyNode;
      });
    });
    setEdges(derived.edges.map((edge) => ({ ...edge, selected: selection.edges.includes(edge.id) })));
  }, [derived, selection]);

  useImperativeHandle(ref, () => ({
    heights() {
      return Object.fromEntries(flow.getNodes().flatMap(
        (node) => (node.type === "step" && node.measured?.height ? [[node.id, node.measured.height]] : []),
      ));
    },
    center() {
      const area = box.current?.getBoundingClientRect();
      if (!area) return { x: 0, y: 0 };
      return flow.screenToFlowPosition({ x: area.x + area.width / 2, y: area.y + area.height / 2 });
    },
    reveal(ids) {
      added.current = ids;
    },
    focus() {
      box.current?.focus({ preventScroll: true });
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

  /** ``point`` of a node as the canvas draws it (inside its group) in the coordinates of the document. */
  const absolute = (id: string, point: Point): Point => {
    const parent = nodes.find((item) => item.id === nodes.find((node) => node.id === id)?.parentId);
    return parent ? { x: parent.position.x + point.x, y: parent.position.y + point.y } : point;
  };
  const resize = useStable((id: string, box: Box) =>
    onEdit({ type: "resize", id, box: { ...box, ...absolute(id, box) } }));
  const collapse = useStable((id: string, collapsed: boolean) =>
    onEdit({ type: "update", id, change: { collapsed } }));
  const open = useStable((id: string) => onOpen(id));
  const actions = useMemo<NodeActions>(() => ({ resize, collapse, open }), [resize, collapse, open]);
  const openLoop = useStable((_: ReactMouseEvent, node: AnyNode) => {
    if (node.type === "step" && node.data.node.kind === FOR_EACH) onOpen(node.id);
  });

  const onNodesChange = useStable((changes: NodeChangeset<AnyNode>) => {
    setNodes((current) => changes.applyTo(current));
    selected(changes.getByType("select"), "nodes");
    // the end of a drag, or a move with the arrow keys
    const moved = changes.getByType("position").filter((change) => change.dragging === false && change.position);
    if (moved.length) {
      const positions = moved.map((change) => [change.id, absolute(change.id, change.position!)]);
      onEdit({ type: "move", positions: Object.fromEntries(positions) });
    }
  });
  const onEdgesChange = useStable((changes: EdgeChangeset<Edge>) => {
    setEdges((current) => changes.applyTo(current));
    selected(changes.getByType("select"), "edges");
  });

  const keepViewport = () => onEdit({ type: "viewport", viewport: flow.getViewport() });
  /** Zoom and fit from the buttons: the viewport they leave is kept, as the one of the pointer is. */
  const view = (action: () => Promise<boolean>) => () => void action().then(keepViewport);

  const bringIntoView = useStable(() => {
    const area = box.current?.getBoundingClientRect();
    if (!added.current.length || !area?.width) return;
    if (!added.current.every((id) => flow.getInternalNode(id)?.measured.height)) return; // not drawn yet
    const bounds = flow.getNodesBounds(added.current);
    added.current = [];
    const { x, y, zoom } = flow.getViewport();
    const [left, top] = [bounds.x * zoom + x, bounds.y * zoom + y];
    const right = shift(left, left + bounds.width * zoom, area.width);
    const down = shift(top, top + bounds.height * zoom, area.height);
    if (right || down) view(() => flow.setViewport({ x: x + right, y: y + down, zoom }))();
  });
  useEffect(bringIntoView, [nodes, bringIntoView]);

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
  const at = (event: { clientX: number; clientY: number }) =>
    flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
  const onDrop = (event: DragEvent) => {
    const data = event.dataTransfer.getData(DRAG_TYPE);
    if (!data) return;
    event.preventDefault();
    onAddItem(JSON.parse(data) as PaletteItem, at(event));
  };
  /** Where the context menu was opened. */
  const asked = useRef<Point>({ x: 0, y: 0 });
  /** Stopped before the menu sees it, what it does not open on keeps the browser's own. */
  const onAsk = (event: ReactMouseEvent) => {
    if (insertsAt(event.target as Element)) asked.current = at(event);
    else event.stopPropagation();
  };

  const tool = (label: string, Icon: typeof ZoomIn, onClick: () => void, disabled = false) => (
    <button type="button" className={buttons.icon} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon size={16} aria-hidden="true" />
    </button>
  );

  return (
    <CanvasMenu
      families={families}
      onPick={(item) => onAddItem(item, asked.current)}
      onClose={() => box.current?.focus({ preventScroll: true })}
    >
      <div
        ref={box}
        tabIndex={-1}
        className={styles.canvas}
        onKeyDown={onKeyDown}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onContextMenu={onAsk}
      // a long press opens the menu too
      onPointerDown={(event) => {
        if (event.pointerType !== "mouse") onAsk(event);
      }}
      >
        <Actions.Provider value={actions}>
          <States.Provider value={states}>
          <Snapshots.Provider value={snapshots}>
          <Quick.Provider value={quick}>
            <ReactFlow<AnyNode, Edge>
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={connected}
              onNodeDoubleClick={openLoop}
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
              <MiniMap
                pannable
                zoomable
                ariaLabel={t("pipeline.minimap")}
                className={styles.minimap}
                style={MINIMAP}
                nodeColor={miniColor}
              />
            </ReactFlow>
          </Quick.Provider>
          </Snapshots.Provider>
          </States.Provider>
        </Actions.Provider>
      </div>
    </CanvasMenu>
  );
});

export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas(props, ref) {
  return (
    <ReactFlowProvider>
      <Flow {...props} ref={ref} />
    </ReactFlowProvider>
  );
});
