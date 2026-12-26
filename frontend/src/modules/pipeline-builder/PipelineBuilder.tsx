import { useQueryClient } from "@tanstack/react-query";
import { Cpu, FilePlus2, FolderInput, FolderOutput, Redo2, Trash2, TriangleAlert, Undo2, Variable, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { ApiError } from "../../api/client";
import { useOwnOperations, useReadFunction, useReadMacro } from "../../api/custom";
import { useComputerParameters, type Parameter } from "../../api/parameters";
import { customKey, projectKey, useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import type { ProjectState } from "../../api/types";
import {
  changeComponent, collapseNodes, readOwnOperation, readSubpipeline, sourceOfSnapshot, takeNodeSnapshot, useNodeInputs,
  useSnapshotStates, useWorkflowCatalog, useWorkflowOrigins, workflowKey, type FollowMode, type GraphIssue, type NodeComponent, type NodeSnapshot,
  type SnapshotState, type Workflow, type WorkflowDocument, type WorkflowGraph, type WorkflowNode,
} from "../../api/workflows";
import type { Scalar } from "../../api/parameters";
import { withOrder } from "../../api/workflowCode";
import { givenIn, useWorkflowRuns } from "../../api/workflowRuns";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { GuideStart } from "../../wiki/GuideStart";
import type { WorkflowPlace } from "../../workspace/links";
import { takesOf, type NodeValues } from "./Bindings";
import { Canvas, type CanvasConnection, type CanvasHandle, type Selection } from "./Canvas";
import { copyItems, misplaced, pasteItems, type Clip } from "./clipboard";
import { firstSettings, LOOKING, valuesFor, withPlaces, written, type Bindings, type Reconfigure } from "./decisions";
import { DeleteWorkflowDialog, NewWorkflowDialog } from "./Dialogs";
import { ExportWorkflowDialog, ImportWorkflowDialog } from "./TransferDialogs";
import {
  applyGraphEdit, groupOf, groupsOf, isFrozen, itemBoxes, newId, notesOf, portsOf, type Point,
} from "./graphAdapter";
import { EngineDialog, useEngineLevels } from "./Engines";
import {
  lackingParameters, policyOf, runnableNodes, useExecution, type Asked, type ErrorPolicy, type Execution, type ExecutionMode,
} from "./execution";
import { LoopPath } from "./LoopPath";
import {
  bodyOf, COLLECTION, firstLoop, FOR_EACH, INPUTS, isInner, isNotInside, knownRounds, LOOP_INPUT, loopIn, NAMED, ROUND,
  tablesOf, variableFrom, viewOf, withTableFrom,
} from "./loops";
import { NodePanel } from "./NodePanel";
import {
  applyChange, carriedBy, carriedOperation, nodeOperation, parametersOf, quickParams, withParameters, type ConfigChange,
} from "./nodeForm";
import { issueText, nodeErrorText, nodeText } from "./nodeText";
import { nodeFamilies, ownItem, type PaletteItem } from "./families";
import { Palette } from "./Palette";
import { PublishDialog } from "./PublishDialog";
import { ResourcesDialog } from "./Resources";
import { ResultsPanel } from "./ResultsPanel";
import { RunMenu } from "./RunMenu";
import { QuickParameters, type NodeForm } from "./Parameters";
import styles from "./PipelineBuilder.module.css";
import { useScope, type Scope } from "./scope";
import { chooseRound, enterLoop, openWorkflow, usePlaceInside, useWorkflowEditor, useWorkflowStore } from "./store";
import { measuresOf } from "./ValueSettings";
import { ParametersOfWorkflow, RunValuesDialog } from "./WorkflowParameters";

const NOTHING: Selection = { nodes: [], edges: [] };
const NO_STATES: Record<string, SnapshotState> = {};
const NO_PARAMETERS: Parameter[] = [];
/** The problems of what is written in a node, and not of its connections. */
const OF_SETTINGS = new Set(["workflow_invalid_config", "workflow_incompatible_type"]);
/** The room a node takes: one added where another is goes beside it. */
const NODE = { width: 220, height: 80, below: 140 };
/** How far a copy is put from what it copies. */
const PASTE_OFFSET = 40;

/** The name of a new output, or of what a loop gathers: "result", or "result_2"... when it is taken. */
function newName(nodes: WorkflowNode[], stem = "result"): string {
  const taken = new Set(nodes.filter((node) => NAMED.has(node.kind)).map((node) => node.config.name));
  let name = stem;
  for (let number = 2; taken.has(name); number++) name = `${stem}_${number}`;
  return name;
}

export function PipelineBuilder() {
  const project = useProject();
  if (!project.data) return null;
  return <Builder key={project.data.path} project={project.data} />;
}

/** What a run of all of it would be. */
const FOR_ALL: Pick<Asked, "scope" | "targets"> = { scope: "all", targets: [] };
const NO_NODE: WorkflowNode = { id: "", kind: "", config: {} };

/** Why no round of a loop can run, whatever is inside: something of its own (``issue``), or before it. */
function whyClosed(flow: WorkflowDocument, graph: WorkflowGraph, loop: string): { issue: GraphIssue | null } | null {
  // that it gives nothing yet does not matter to who looks inside
  const issues = graph.issues.filter((issue) => issue.node_id !== loop || !(isInner(issue) || issue.code === "workflow_nothing_given"));
  if (runnableNodes(flow, { ...graph, issues }).has(loop)) return null;
  return { issue: issues.find((issue) => issue.node_id === loop) ?? null };
}

/** Every problem of a workflow: those of the inside of a loop as they are said in there. */
function allIssues(flow: WorkflowDocument, graph: WorkflowGraph) {
  type Listed = { issue: GraphIssue; inside: WorkflowNode | null; document: WorkflowDocument };
  const own = graph.issues.filter((issue) => !isInner(issue)).map((issue): Listed => ({ issue, inside: null, document: flow }));
  return [...own, ...flow.definition.nodes.flatMap((node): Listed[] => (graph.inside?.[node.id]?.issues ?? [])
    .map((issue) => ({ issue, inside: node, document: viewOf(flow, node.id) ?? flow })))];
}

/** Put a new node where it was asked for. */
type Place = (
  config: Record<string, unknown>, label?: string,
  made?: { snapshot?: NodeSnapshot; component?: NodeComponent; bindings?: Bindings },
) => void;

type DialogKind = "new" | "import" | "export" | "delete" | "engine" | "resources" | "parameters" | "publish" | null;

function Builder({ project }: { project: ProjectState }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const entries = project.manifest.workflows ?? [];
  const asked = useWorkflowStore((state) => state.open[project.path]);
  const current = entries.find((entry) => entry.id === asked) ?? entries[0] ?? null;
  const computer = useComputerParameters().data;
  const editor = useWorkflowEditor(project.path, current?.id ?? null, JSON.stringify([
    computer,
    project.manifest.settings, project.manifest.datasets.map((dataset) => {
      const link = project.manifest.sources[dataset.source ?? ""]?.published;
      return [dataset.id, dataset.name, dataset.engine, link?.workflow, link?.node, link?.published_at];
    }),
    project.manifest.pipelines, project.manifest.operations,
  ]));
  const catalog = useWorkflowCatalog();
  const operations = useOperations(i18n.resolvedLanguage ?? "en");
  const own = useOwnOperations().data;
  const canvas = useRef<CanvasHandle>(null);
  const [selection, setSelection] = useState<Selection>(NOTHING);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [listing, setListing] = useState(false);

  const { datasets } = project.manifest;
  const ofProject = (project.manifest.settings as { parameters?: Parameter[] } | undefined)?.parameters ?? NO_PARAMETERS;
  const origins = useWorkflowOrigins(project);
  /** The workflow, whatever is on screen; ``document`` and what goes with it are those of the inside of a loop, when one is
   *  open. */
  const { document: flow, graph: flowGraph } = editor;
  const { opened, rounds } = usePlaceInside(project.path, current?.id ?? "");
  const loopNode = loopIn(flow, opened);
  const loop = loopNode?.id ?? null;
  const runsKept = useWorkflowRuns(project.path, current?.id ?? null).data;
  const roundsKnown = useMemo(() => (loopNode ? knownRounds(loopNode, runsKept ?? []) : null), [loopNode, runsKept]);
  const round: Scalar | undefined = loop !== null && loop in rounds ? rounds[loop] : roundsKnown?.values[0];
  const outer = useScope(editor, null);
  const scope = useScope(editor, loop, round);
  const { document, graph, edit, read, check } = scope;
  // it was removed, here or by undoing
  useEffect(() => {
    if (flow && current && opened !== null && loop === null) enterLoop(project.path, current.id, null);
  }, [flow, current, opened, loop, project.path]);
  const engine = useEngineLevels(flow, (project.manifest.settings as { engine?: unknown } | undefined)?.engine);
  const untrusted = graph?.untrusted;
  const describe = useCallback(
    (node: WorkflowNode) => nodeText(
      t, node, operations.data ?? [], datasets, new Set(untrusted?.map((item) => item.node_id)),
    ),
    [t, operations.data, datasets, untrusted],
  );

  const select = (id: string | null) => {
    setSelection(NOTHING);
    setNotice(null);
    setListing(false);
    if (id) openWorkflow(project.path, id);
  };
  // opened from somewhere else at a workflow and a node of it
  const { state: place } = useLocation() as { state: WorkflowPlace | null };
  useEffect(() => {
    if (!place?.workflow) return;
    setSelection({ nodes: place.node ? [place.node] : [], edges: [] });
    enterLoop(project.path, place.workflow, null);
    openWorkflow(project.path, place.workflow);
  }, [place, project.path]);
  const added = (state: ProjectState & { workflow: Workflow }) => {
    client.setQueryData(workflowKey(project.path, state.workflow.id), state.workflow);
    setDialog(null);
    select(state.workflow.id);
  };

  /** The focus goes to the canvas once the workflow is on screen again. */
  const leaving = useRef(false);
  useEffect(() => {
    if (loop === null && leaving.current) canvas.current?.focus();
    leaving.current = false;
  }, [loop]);
  /** Show the inside of a loop, or the workflow, with something of it selected. */
  const goTo = (inside: string | null, chosen: Selection = NOTHING) => {
    if (!current) return;
    leaving.current = inside === null;
    if (inside !== loop) setNotice(null);
    enterLoop(project.path, current.id, inside);
    setSelection(chosen);
  };
  const pickRound = (of: string, value: Scalar | undefined) => current && chooseRound(project.path, current.id, of, value);

  /** A free place for something new: under the selected node or note, else in the middle of what is shown. */
  const spot = (): Point => {
    const base = read();
    if (!base) return { x: 0, y: 0 };
    const at = itemBoxes(base);
    const under = selection.nodes.length === 1 ? at[selection.nodes[0]] : undefined;
    const center = canvas.current?.center() ?? { x: 0, y: 0 };
    const point = under ? { x: under.x, y: under.y + NODE.below } : { x: center.x - NODE.width / 2, y: center.y - NODE.height / 2 };
    const taken = Object.values(at);
    while (taken.some((other) => Math.abs(other.x - point.x) < NODE.width && Math.abs(other.y - point.y) < NODE.height)) {
      point.x += NODE.width + 40;
    }
    return point;
  };

  /** Select what was just added; where nobody pointed at a place, it may have to be brought into view. */
  const chosen = (ids: string[], pointed = false) => {
    setSelection({ nodes: ids, edges: [] });
    setNotice(null);
    if (!pointed) canvas.current?.reveal(ids);
  };

  /** A group around the selected nodes and notes; without any, an empty one. */
  const group = (position?: Point) => {
    const base = read();
    if (!base) return;
    const id = newId("g");
    const items = itemBoxes(base);
    const members = position ? [] : selection.nodes.filter((item) => items[item]);
    const at = position ?? spot();
    edit((doc) => applyGraphEdit(doc, {
      type: "addGroup", id, label: t("pipeline.groupNumber", { number: groupsOf(doc).length + 1 }), members, position: at,
      heights: canvas.current?.heights(),
    }));
    chosen([id], Boolean(position));
  };

  const add = (item: PaletteItem, position?: Point) => {
    const base = read();
    if (!base) return;
    if (loop !== null && isNotInside(item.kind)) {
      return setNotice(t(item.kind === FOR_EACH ? "loops.noNested" : "loops.noSources"));
    }
    if (item.kind === "group") return group(position);
    if (item.kind === "note" || item.kind === "markdown") {
      const id = newId("a");
      const at = position ?? spot();
      edit((doc) => applyGraphEdit(doc, { type: "addAnnotation", id, annotationType: item.kind as "note" | "markdown", position: at }));
      return chosen([id], Boolean(position));
    }
    const at = position ?? spot();
    const place: Place = (config, label, { snapshot, component, bindings } = {}) => {
      const id = newId("n");
      const kind = item.kind === "snapshot" ? "source" : item.kind;
      edit((doc) => applyGraphEdit(doc, { type: "addNode", id, kind, config, label, snapshot, component, bindings, position: at }));
      chosen([id], Boolean(position));
    };
    if (item.kind === "source") return place({ source: item.name });
    if (item.kind === "snapshot") {
      return void inThisWorkflow(() => sourceOfSnapshot(item.name), ({ source, snapshot }) => place({ source }, undefined, { snapshot }));
    }
    if (item.kind === "output") return place({ name: newName(base.definition.nodes) });
    if (item.kind === COLLECTION) return place({ name: newName(base.definition.nodes, "values"), as: "list", type: "string" });
    if (item.kind === LOOP_INPUT) return place(item.name === ROUND ? {} : { input: item.name });
    if (item.kind === FOR_EACH) {
      return place(firstLoop("result", [newId("n"), newId("n"), newId("e")],
        variableFrom("", (base.definition.parameters ?? []).map((parameter) => parameter.id))));
    }
    if (item.kind === "custom") {
      const found = ownItem(own, item.name);
      return found && void inThisWorkflow(() => readOwnOperation(found), ({ label, config, component, state }) => {
        if (state) { // it was only in the library
          client.setQueryData(projectKey, state);
          void client.invalidateQueries({ queryKey: customKey });
        }
        place(config, label, { component: component ?? undefined });
      });
    }
    if (item.kind === "subpipeline") return void copyPipeline(item.name, place);
    if (item.kind === "value") {
      const measure = catalog.data && measuresOf(catalog.data).find((other) => other.name === item.name);
      return measure && place({ measure: measure.name, type: measure.types[0] });
    }
    const first = firstSettings(item.kind, item.name, t("rules.hasRows"));
    if (first) return place(first.config, undefined, { bindings: first.bindings });
    place({ operation: item.name, kwargs: {} });
  };

  /** The workflow on screen: what was asked of one is not put in another. */
  const codeSeen = useRef(false);
  const shown = useRef("");
  shown.current = `${current?.id ?? ""} ${loop ?? ""}`;
  /** Do ``use`` with what the server answers, or say why it cannot; nothing of it once another workflow is on screen. */
  const inThisWorkflow = async <T,>(ask: () => Promise<T | null>, use: (answer: T) => void) => {
    const workflow = shown.current;
    try {
      const answer = await ask();
      if (answer !== null && shown.current === workflow) use(answer);
    } catch (error) {
      if (shown.current !== workflow || (error instanceof ApiError && error.code === "task_cancelled")) return;
      const base = read();
      setNotice(error instanceof ApiError && base && error.code !== "untrusted_code"
        ? nodeErrorText(t, error, base, describe) : errorText(t, error));
    }
  };

  /** A subpipeline has the steps inside, with the data they need, which the server copies. */
  const copyPipeline = async (name: string, place: Place) => {
    const workflow = shown.current;
    const [from, ...rest] = name.split(":");
    const id = rest.join(":");
    try {
      const { label, pipeline, component, warnings } = await readSubpipeline(from === "pipeline" ? { pipeline: id } : { dataset: id });
      if (shown.current !== workflow) return;
      place({ pipeline }, label, { component: component ?? undefined });
      if (warnings.length) {
        setNotice(warnings.map(({ code, count }) => t(`pipeline.fixedRows_${code}`, { count })).join(" "));
      }
    } catch (error) {
      if (shown.current === workflow) setNotice(errorText(t, error));
    }
  };

  /** Put a node at another version of what it was made from, or make it follow it another way. */
  const follow = (node: string, mode: FollowMode, digest?: string) => inThisWorkflow(async () => {
    await configuring.current; // what was being typed
    for (;;) {
      const base = read();
      if (!base) return null;
      const made = await changeComponent(scope.whole(base), node, mode, digest, loop);
      if (read() === base) return made; // else it changed meanwhile: from what it is now
    }
  }, ({ config, component, bindings }) => edit((doc) => applyGraphEdit(doc, {
    type: "component", node, config, component: component ?? undefined, bindings,
  })));

  /** The selected steps, or those of the selected groups, as one node; the frame left with only that node goes. */
  const collapse = async () => {
    const workflow = shown.current;
    const chosenIds = selection.nodes;
    await configuring.current; // what was being typed
    try {
      for (;;) {
        const base = read();
        if (!base || shown.current !== workflow) return;
        const frames = groupsOf(base).filter((item) => chosenIds.includes(item.id));
        const inside = new Set([...chosenIds, ...frames.flatMap((item) => item.nodes ?? [])]);
        const nodes = base.definition.nodes.filter((node) => inside.has(node.id)).map((node) => node.id);
        const made = await collapseNodes(
          scope.whole(base), nodes, frames.length === 1 ? frames[0].label || undefined : undefined, loop,
        );
        if (shown.current !== workflow) return;
        if (read() !== base) continue; // it changed meanwhile: from what it is now
        const now = loop === null ? made.document : viewOf(made.document, loop)!;
        const empty = groupsOf(now).filter((item) => frames.some((frame) => frame.id === item.id)
          && !item.annotations?.length && (item.nodes ?? []).every((id) => id === made.node_id));
        edit(() => (empty.length
          ? applyGraphEdit(now, { type: "remove", nodes: empty.map((item) => item.id), edges: [] }) : now));
        return chosen([made.node_id]);
      }
    } catch (error) {
      if (shown.current !== workflow) return;
      const base = read();
      setNotice(error instanceof ApiError && base
        ? issueText(t, { code: error.code, message: error.message, node_id: null, edge_id: null }, base, describe)
        : errorText(t, error));
    }
  };

  /** Put ``content`` in the workflow, ``times`` offsets away from where it was copied, and select it. */
  const put = (content: Clip, times: number) => {
    const wrong = misplaced(content, loop !== null);
    if (wrong.length) {
      return setNotice(t(loop === null ? "loops.onlyInside" : wrong.some((node) => node.kind === FOR_EACH) ? "loops.noNested"
        : "loops.noSources"));
    }
    let made: string[] = [];
    edit((doc) => {
      const result = pasteItems(doc, content, { x: times * PASTE_OFFSET, y: times * PASTE_OFFSET });
      made = result.ids;
      return result.document;
    });
    if (made.length) chosen(made);
  };
  const copySelection = (): Clip | null => {
    const base = read();
    return base ? copyItems(base, selection.nodes) : null;
  };
  const copy = () => {
    const content = copySelection();
    if (content) useWorkflowStore.setState({ clip: { content, pastes: 0 } });
    return Boolean(content);
  };
  const paste = () => {
    const clip = useWorkflowStore.getState().clip;
    if (!clip) return;
    useWorkflowStore.setState({ clip: { ...clip, pastes: clip.pastes + 1 } });
    put(clip.content, clip.pastes + 1);
  };
  const duplicate = () => {
    const content = copySelection();
    if (content) put(content, 1);
  };
  const selectAll = () => {
    const base = read();
    if (!base) return;
    const nodes = [...groupsOf(base), ...base.definition.nodes, ...notesOf(base)].map((item) => item.id);
    setSelection({ nodes, edges: base.definition.edges.map((link) => link.id) });
  };
  const ungroup = () => {
    const base = read();
    if (!base) return;
    const frames = new Set(selection.nodes.flatMap((id) =>
      groupsOf(base).some((item) => item.id === id) ? [id] : groupOf(base, id)?.id ?? []));
    if (!frames.size) return;
    edit((doc) => applyGraphEdit(doc, { type: "remove", nodes: [...frames], edges: [] }));
    setSelection((current) => ({ ...current, nodes: current.nodes.filter((id) => !frames.has(id)) }));
  };

  /** The changes of parameters on their way, one after another. */
  const configuring = useRef<Promise<unknown>>(Promise.resolve());

  /** Keep a change of the parameters of a node, unless Core finds one of its new values wrong. */
  const configure = (nodeId: string, change: ConfigChange): Promise<string | null> => {
    const changed = (doc: WorkflowDocument) => {
      const node = doc.definition.nodes.find((item) => item.id === nodeId);
      if (!node) return doc;
      const kwargs = applyChange(parametersOf(node), change);
      if (JSON.stringify(kwargs) === JSON.stringify(parametersOf(node))) return doc;
      return applyGraphEdit(doc, { type: "config", node: nodeId, config: withParameters(node, kwargs) });
    };
    const next = configuring.current.then(async () => {
      const base = read();
      const candidate = base && changed(base);
      if (!candidate || candidate === base) return null;
      const set = Object.keys(change.set);
      if (set.length) {
        const checked = await check(candidate);
        const refused = checked.issues.find((issue) => issue.node_id === nodeId && issue.code === "workflow_invalid_config"
          && set.some((name) => issue.message.includes(`parameter '${name}'`)));
        if (refused) return issueText(t, refused, candidate, describe);
      }
      edit(changed);
      return null;
    }).catch((error: unknown) => errorText(t, error));
    configuring.current = next;
    return next;
  };

  /** Keep a change of the workflow, or of the inside of a loop, once Core has read it and it brings no new problem to
   *  ``node``. */
  const attemptIn = ({ graph, read, check, edit }: Scope) => (
    change: (doc: WorkflowDocument) => WorkflowDocument, node?: string,
  ): Promise<string | null> => {
    const next = configuring.current.then(async () => {
      const base = read();
      const candidate = base && change(base);
      if (!candidate || candidate === base) return null;
      const checked = await check(candidate);
      const before = new Set(graph?.issues.map((issue) => issue.code + issue.message));
      const refused = checked.issues.find((issue) => (issue.node_id === node || issue.code === "workflow_cycle")
        && !before.has(issue.code + issue.message));
      if (node && refused) return issueText(t, refused, candidate, describe);
      edit(change);
      return null;
    }).catch((error: unknown) => errorText(t, error));
    configuring.current = next;
    return next;
  };

  /**
   * Keep another configuration of a node that decides, checks or joins branches. What is written has to be right; what
   * is still to be written can wait, and the graph says it: a case without its values, or a name without where it
   * comes from.
   */
  const reconfigure = (
    nodeId: string, change: Reconfigure,
    /** What has to be done before, such as making a parameter. */
    first: (doc: WorkflowDocument) => WorkflowDocument = (doc) => doc,
  ): Promise<string | null> => {
    const next = configuring.current.then(async () => {
      const now = read();
      const base = now && first(now);
      const node = base?.definition.nodes.find((item) => item.id === nodeId);
      if (!base || !node) return null;
      const put = (item: WorkflowNode) => applyGraphEdit(base, {
        type: "config", node: nodeId, config: item.config, bindings: item.bindings ?? {},
      });
      const made = change(node);
      if (made === null || typeof made === "string") return made;
      const { config, bindings: given = node.bindings ?? {} } = made;
      const wanted = { ...node, config, bindings: given };
      const names = (await check(put(wanted))).bindings?.[nodeId];
      const { bindings, lacking } = valuesFor(wanted, names, base.definition.parameters ?? []);
      const whole = written({ ...wanted, bindings: withPlaces(bindings, lacking) });
      if (whole) {
        const before = new Set(graph?.issues.map((issue) => issue.code + issue.message));
        const candidate = put(whole);
        const refused = (await check(candidate)).issues.find((issue) => issue.node_id === nodeId && !isInner(issue)
          && OF_SETTINGS.has(issue.code) && !before.has(issue.code + issue.message));
        if (refused) return issueText(t, refused, candidate, describe);
      }
      edit((doc) => applyGraphEdit(first(doc), { type: "config", node: nodeId, config, bindings }));
      return null;
    }).catch((error: unknown) => errorText(t, error));
    configuring.current = next;
    return next;
  };

  // the node whose parameters are shown: the only thing selected
  const selected = selection.nodes.length === 1 && !selection.edges.length
    ? document?.definition.nodes.find((node) => node.id === selection.nodes[0])
    : undefined;
  // the fields of a custom node are those of the code or the macro it carries, which is only read
  const carried = carriedBy(selected);
  const readFunction = useReadFunction(carried.source);
  const readMacro = useReadMacro(carried.macro);
  const ownDefinition = carried.source !== null && !readFunction.settling ? readFunction.data?.operation
    : carried.macro ? readMacro.data?.operation : null;
  const operation = !selected || !catalog.data ? null
    : selected.kind === "custom" ? carriedOperation(ownDefinition, operations.data ?? [])
    : nodeOperation(selected, catalog.data, operations.data ?? []);
  const savedNodes = loop === null ? editor.saved?.document.definition.nodes
    : bodyOf(loopIn(editor.saved?.document, loop) ?? NO_NODE).nodes;
  // inside a loop an output says how the tables of the rounds go together, by their columns
  const looks = selected && !(loop === null ? ["source", "output"] : [LOOP_INPUT, COLLECTION]).includes(selected.kind);
  const known = looks && savedNodes?.some((node) => node.id === selected.id);
  const reaching = useNodeInputs(project.path, current?.id ?? "", known ? selected.id : null, editor.saved?.revision ?? "",
    engine.general, { loop, rounds });

  /** The steps selected: what a part of a run is asked with. */
  const chosenSteps = selection.nodes.filter((id) => document?.definition.nodes.some((node) => node.id === id));
  const settle = useCallback(async () => {
    await configuring.current; // what was being typed
    return editor.settle();
  }, [editor.settle]);
  /** The parameters without a value that would be needed; a round of a loop needs those of all of it. */
  const lackingFor = useCallback((what?: Pick<Asked, "scope" | "targets">) => (!flow || !flowGraph ? []
    : lackingParameters(flow, flowGraph, what && loop !== null ? { scope: "until", targets: [loop] } : what)), [flow, flowGraph, loop]);
  const closed = useMemo(() => {
    const problem = flow && flowGraph && loop !== null ? whyClosed(flow, flowGraph, loop) : null;
    return { why: problem, problem: problem !== null, waits: loop !== null && lackingFor(FOR_ALL).length > 0 };
  }, [flow, flowGraph, loop, lackingFor]);
  const onRoundGone = useCallback(() => {
    if (current && loop !== null) chooseRound(project.path, current.id, loop, undefined);
  }, [current, loop, project.path]);
  const running = useExecution({
    project: project.path, id: current?.id ?? null, document, graph, revision: editor.saved?.revision ?? null, origins,
    unsent: editor.unsent, settle, engine: engine.general, selected: selected?.id ?? null, loop, rounds, closed, onRoundGone,
  });
  /** The run that waits for the values of its parameters. */
  const [asking, setAsking] = useState<Asked | null>(null);
  const lacking = useMemo(() => lackingFor(), [lackingFor]);
  const declared = flow?.definition.parameters ?? NO_PARAMETERS;
  const execution: Execution = {
    ...running,
    start: async (what) => {
      // what was asked with other values has them already, unless one is missing since
      const missing = lackingFor(what).filter((id) => !(id in (what.parameters ?? {})));
      if (missing.length) setAsking(what);
      else await running.start(what);
    },
  };
  const frozen = Boolean(editor.saved?.document.definition.nodes.some(isFrozen));
  const snapshots = useSnapshotStates(project.path, current?.id ?? "", editor.saved?.revision ?? "", origins, frozen) ?? NO_STATES;
  /** The node whose table is being kept. */
  const [freezing, setFreezing] = useState<string | null>(null);
  const freeze = async (node: string) => {
    setFreezing(node);
    setNotice(null);
    await inThisWorkflow(async () => {
      const revision = await settle();
      return revision === null ? null : takeNodeSnapshot(current!.id, node, revision, engine.general);
    }, ({ snapshot }) => edit((doc) => applyGraphEdit(doc, { type: "snapshot", node, snapshot })));
    setFreezing(null);
  };
  const setMode = (mode: ExecutionMode) => editor.edit((doc) => ({ ...doc, execution: { ...doc.execution, mode } }));
  const setPolicy = (policy: ErrorPolicy) =>
    editor.edit((doc) => ({ ...doc, execution: { ...doc.execution, error_policy: policy } }));

  const columnsHint = (): string | null => {
    if (!operation?.params.some((param) => param.kind === "column" || param.kind === "columns") || !document) return null;
    if (!document.definition.edges.some((link) => link.to.node === selected!.id)) return t("pipeline.connectForColumns");
    const problem = reaching.data?.inputs.some((input) => !input.columns) ? reaching.data.problem : null;
    if (!problem) return null;
    const message = issueText(t, { ...problem, edge_id: null }, document, describe);
    return t("pipeline.columnsUnknown", { message });
  };
  const values: NodeValues | null = selected && document && graph && catalog.data ? {
    node: selected, document, takes: takesOf(graph, selected.id), worth: graph.parameters ?? [], describe, attempt: attemptIn(scope),
    columns: known && reaching.data && reaching.data.inputs.every((input) => input.columns)
      ? reaching.data.inputs.flatMap((input) => input.columns!.map((column) => column.name)) : null,
    measures: LOOKING.has(selected.kind) ? measuresOf(catalog.data, selected.kind) : null,
    reaching: known && reaching.data ? reaching.data.inputs : [],
    settings: (change, first) => reconfigure(selected.id, change, first), onRefused: setNotice,
    onEdit: (change) => edit((doc) => applyGraphEdit(doc, change)),
  } : null;
  const form: NodeForm | null = selected && operation && values ? {
    values,
    node: selected.id,
    operation,
    parameters: parametersOf(selected),
    inputs: reaching.data?.inputs ?? [],
    hint: columnsHint(),
    configure: (change) => configure(selected.id, change),
    onRefused: setNotice,
  } : null;

  const step = (way: "undo" | "redo") => {
    setNotice(null);
    // after what was being typed, which taking the focus away has just kept
    void configuring.current.then(() => editor.step(way)).catch((error: unknown) => setNotice(errorText(t, error)));
  };

  // The shortcuts of the canvas, as the shell and Data Cleaning have them: Ctrl, or Cmd on macOS
  const builder = useRef<HTMLDivElement>(null);
  const onShortcut = useRef<(event: KeyboardEvent) => void>(() => {});
  onShortcut.current = (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    // a field has its own copy and undo, and a dialog its own keys
    if (target.closest("input, textarea, select, [contenteditable=true]")) return;
    if (window.document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
    const here = target === window.document.body || Boolean(builder.current?.contains(target));
    const key = event.key.toLowerCase();
    let done = true;
    if (key === "z" && !event.shiftKey) step("undo");
    else if (key === "y" || (key === "z" && event.shiftKey)) step("redo");
    else if (!here) done = false;
    else if (key === "c" && !window.getSelection()?.toString()) done = copy();
    else if (key === "v" && useWorkflowStore.getState().clip) paste();
    else if (key === "d" && selection.nodes.length) duplicate();
    else if (key === "g" && event.shiftKey) ungroup();
    else if (key === "g" && selection.nodes.length) group();
    else if (key === "a") selectAll();
    else done = false;
    if (done) event.preventDefault();
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onShortcut.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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
      const made = applyGraphEdit(free, { type: "connect", id, ...connection, ordered: Boolean(port?.variadic) });
      if (target.kind !== FOR_EACH || connection.targetPort !== INPUTS) return made;
      const giver = doc.definition.nodes.find((item) => item.id === connection.source)!;
      const config = withTableFrom(made, target.id, { node: giver.id, port: connection.sourcePort }, describe(giver).title);
      return config ? applyGraphEdit(made, { type: "config", node: target.id, config }) : made;
    };
    const candidate = change(base);
    if (candidate === base) return;
    try {
      const checked = await check(candidate);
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
  const engineDialog = dialog === "engine" && (
    <EngineDialog
      levels={engine}
      onWorkflow={(chosenEngine) => editor.edit((doc) => (
        { ...doc, execution: { ...doc.execution, engine: chosenEngine } }
      ))}
      onClose={() => setDialog(null)}
    />
  );
  const resourcesDialog = dialog === "resources" && flow && (
    <ResourcesDialog
      document={flow}
      onChange={(change) => editor.edit((doc) => ({ ...doc, execution: change(doc.execution) }))}
      onClose={() => setDialog(null)}
    />
  );
  const parametersDialog = dialog === "parameters" && flow && flowGraph && (
    <ParametersOfWorkflow
      document={flow}
      worth={flowGraph.parameters ?? []}
      project={ofProject}
      describe={describe}
      attempt={attemptIn(outer)}
      onClose={() => setDialog(null)}
    />
  );
  const runValuesDialog = asking && flowGraph && (
    <RunValuesDialog
      parameters={declared}
      worth={flowGraph.parameters ?? []}
      needed={lackingFor(asking)}
      last={execution.runs.full ? givenIn(execution.runs.full) : {}}
      asked={asking}
      onRun={(what) => void running.start(what)}
      onClose={() => setAsking(null)}
    />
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
        <GuideStart module="pipeline-builder" />
        {dialogs}
      </div>
    );
  }

  const families = catalog.data ? nodeFamilies(t, {
    catalog: catalog.data, operations: operations.data ?? [], manifest: project.manifest, own,
    tables: loopNode ? tablesOf(loopNode) : null,
  }) : [];
  const issues = flow && flowGraph ? allIssues(flow, flowGraph) : [];
  const loading = editor.loading || catalog.isPending || operations.isPending;
  const failure = editor.loadError ?? catalog.error ?? operations.error;
  const history = (way: "undo" | "redo", Icon: typeof Undo2) => {
    const { can, results } = editor[way];
    const name = t(`pipeline.${way}`);
    return (
      <button
        type="button"
        className={buttons.icon}
        aria-label={name}
        title={can ? t(results ? "pipeline.changesResults" : "pipeline.changesDrawing", { action: name }) : name}
        disabled={!can}
        onClick={() => step(way)}
      >
        <Icon size={16} aria-hidden="true" />
      </button>
    );
  };
  return (
    <div ref={builder} className={styles.builder}>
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
        {document && graph && (
          <RunMenu
            execution={execution}
            selected={chosenSteps}
            name={chosenSteps.length === 1 ? describe(document.definition.nodes.find((node) => node.id === chosenSteps[0])!).title : ""}
            onMode={setMode}
            policy={policyOf(document)}
            onPolicy={setPolicy}
            onResources={() => setDialog("resources")}
            onOther={declared.length ? () => setAsking({ mode: "full", scope: "all", targets: [] }) : undefined}
            inside={loop !== null}
          />
        )}
        {action("new", t("pipeline.new"), FilePlus2)}
        {action("import", t("pipeline.import"), FolderInput)}
        {action("export", t("pipeline.export"), FolderOutput)}
        {action("delete", t("pipeline.delete"), Trash2)}
        {document && action("engine", t("pipeline.engineButton", { engine: t(`engine.${engine.current}`) }), Cpu)}
        {document && graph && action(
          "parameters", t(lacking.length ? "parameters.buttonLacking" : "parameters.button", { total: declared.length }),
          lacking.length ? TriangleAlert : Variable,
        )}
        {history("undo", Undo2)}
        {history("redo", Redo2)}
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
      {listing && issues.length > 0 && (
        <ul className={styles.problemList} aria-label={t("pipeline.problemList")}>
          {issues.map(({ issue, inside, document: there }, index) => (
            <li key={index}>
              <button
                type="button"
                className={styles.problem}
                onClick={() => goTo(inside?.id ?? null, issue.node_id
                  ? { nodes: [issue.node_id], edges: [] }
                  : { nodes: [], edges: issue.edge_id ? [issue.edge_id] : [] })}
              >
                {inside ? t("loops.issueInside", { name: describe(inside).title, message: issueText(t, issue, there, describe) })
                  : issueText(t, issue, there, describe)}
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
        <div className={styles.stage}>
          <Palette families={families} onAdd={(item) => add(item)} />
          {loopNode && (
            <LoopPath
              key={loopNode.id}
              workflow={current.name}
              loop={describe(loopNode).title}
              known={roundsKnown}
              chosen={rounds[loopNode.id]}
              onRound={(value) => pickRound(loopNode.id, value)}
              onLeave={() => goTo(null, { nodes: [loopNode.id], edges: [] })}
              problem={!closed.why ? null : closed.why.issue
                ? t("loops.closedBy", { message: issueText(t, closed.why.issue, flow!, describe) }) : t("loops.closedBefore")}
            />
          )}
          <div className={styles.body}>
            <Canvas
              key={shown.current}
              ref={canvas}
              document={document}
              graph={graph}
              catalog={catalog.data}
              describe={describe}
              selection={selection}
              states={execution.states}
              snapshots={snapshots}
              quick={form && quickParams(form.operation).length
                ? { node: form.node, content: <QuickParameters form={form} /> }
                : null}
              onSelection={setSelection}
              onEdit={(change) => edit((doc) => applyGraphEdit(doc, change))}
              onConnect={(connection) => void connect(connection)}
              onOpen={(id) => goTo(id)}
              families={families}
              onAddItem={add}
            />
            <NodePanel
              form={form}
              values={values}
              inside={loopNode ?? null}
              onOpen={(id) => goTo(id)}
              engines={(loop === null ? editor.engines : flowGraph?.inside?.[loop]?.engines) ?? {}}
              reaching={known ? reaching.data : undefined}
              document={document}
              graph={graph}
              catalog={catalog.data}
              operations={operations.data ?? []}
              selection={selection}
              datasets={datasets}
              workflow={current.id}
              freezing={{
                state: selected && snapshots[selected.id], can: Boolean(selected && execution.runnable.has(selected.id)),
                busy: freezing !== null, onTake: () => void (selected && freeze(selected.id)),
              }}
              onFollow={follow}
              onAskVersion={(node, mode, digest) => changeComponent(scope.whole(document), node, mode, digest, loop)}
              describe={describe}
              onEdit={(change) => edit((doc) => applyGraphEdit(doc, change))}
              onConnect={(connection, replaces) => void connect(connection, replaces)}
              onRemove={remove}
              onGroup={() => group()}
              onCollapse={() => void collapse()}
              onCopy={() => void copy()}
              onDuplicate={duplicate}
            />
          </div>
          <ResultsPanel
            key={shown.current}
            project={project.path}
            workflow={current.id}
            inside={loop !== null}
            rounds={rounds}
            onRound={pickRound}
            onInside={(of, value, node) => {
              pickRound(of, value);
              goTo(of, { nodes: node ? [node] : [], edges: [] });
            }}
            document={document}
            describe={describe}
            execution={execution}
            selected={selected?.id ?? null}
            onSelect={(id) => setSelection({ nodes: [id], edges: [] })}
            onPublish={() => setDialog("publish")}
            code={{
              source: { project: project.path, id: current.id, document: flow!, origins, engine: engine.general, settle },
              name: current.name, loop, selected: chosenSteps, operations: operations.data ?? [],
              // with a problem, or a value that is missing, only what does not need it can be written
              // (nor is what only feeds a snapshot in the whole script)
              whole: !issues.length && !lacking.length && !frozen,
              onOrder: (preference) => editor.edit((doc) => withOrder(doc, preference)),
            }}
            codeSeen={codeSeen}
          />
        </div>
      )}
      {dialogs}
      {engineDialog}
      {resourcesDialog}
      {parametersDialog}
      {runValuesDialog}
      {dialog === "publish" && loop === null && execution.runs.full && (
        <PublishDialog
          project={project.path}
          workflow={current.id}
          run={execution.runs.full}
          selected={selected ? { id: selected.id, name: describe(selected).title } : null}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
