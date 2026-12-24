/**
 * Copying and pasting on the canvas. A copy is a piece of a document: nodes, the connections among them, notes,
 * comments and groups. Pasting puts it in a document under new ids.
 */
import type { Parameter } from "../../api/parameters";
import type { CanvasAnnotation, CanvasGroup, WorkflowDocument, WorkflowEdge, WorkflowNode } from "../../api/workflows";
import {
  annotationsOf, applyGraphEdit, bindingsOf, groupBox, groupOf, groupsOf, itemBoxes, newId, notesOf, usesParameter, type Box,
  type Point,
} from "./graphAdapter";

export interface Clip {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  /** Notes and the comments of the copied nodes. */
  annotations: CanvasAnnotation[];
  groups: CanvasGroup[];
  /** The parameters its nodes take their values from. */
  parameters: Parameter[];
  /** Where each node, note and group was. */
  places: Record<string, Box>;
}

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** What ``ids`` choose, with the members of the chosen groups; null when that is nothing. */
export function copyItems(document: WorkflowDocument, ids: string[]): Clip | null {
  const items = itemBoxes(document);
  const groups = groupsOf(document).filter((group) => ids.includes(group.id));
  const chosen = new Set([...ids, ...groups.flatMap((group) => [...(group.nodes ?? []), ...(group.annotations ?? [])])]);
  const nodes = document.definition.nodes.filter((node) => chosen.has(node.id));
  const notes = notesOf(document).filter((note) => chosen.has(note.id));
  if (!nodes.length && !notes.length && !groups.length) return null;
  const copied = new Set(nodes.map((node) => node.id));
  const comments = annotationsOf(document).filter((item) => item.type === "comment" && copied.has(item.node ?? ""));
  const places = Object.fromEntries([
    ...[...nodes, ...notes].map((item) => [item.id, items[item.id]]),
    ...groups.map((group) => [group.id, groupBox(document, group, items)]),
  ]);
  return copy({
    nodes,
    edges: document.definition.edges.filter((edge) => copied.has(edge.from.node) && copied.has(edge.to.node)),
    annotations: [...notes, ...comments],
    groups,
    parameters: (document.definition.parameters ?? []).filter((item) => nodes.some((node) => usesParameter(node, item.id))),
    places,
  });
}

/** The name of an output that no other has: the same one, or with the next free number. */
function free(taken: Set<unknown>, name: unknown): unknown {
  if (typeof name !== "string" || !taken.has(name)) return name;
  const stem = name.replace(/_\d+$/, "");
  let number = 2;
  while (taken.has(`${stem}_${number}`)) number++;
  return `${stem}_${number}`;
}

/** ``clip`` put in ``document``, ``offset`` away from where it was copied; ``ids``: of what was made. */
export function pasteItems(document: WorkflowDocument, clip: Clip, offset: Point): { document: WorkflowDocument; ids: string[] } {
  const names = new Map<string, string>();
  for (const node of clip.nodes) names.set(node.id, newId("n"));
  for (const item of clip.annotations) names.set(item.id, newId("a"));
  for (const group of clip.groups) names.set(group.id, newId("g"));
  const moved = (id: string) => ({ x: clip.places[id].x + offset.x, y: clip.places[id].y + offset.y });
  const size = (id: string) => ({ width: clip.places[id].width, height: clip.places[id].height });

  const taken = new Set<unknown>(document.definition.nodes.filter((node) => node.kind === "output").map((node) => node.config.name));
  const nodes = clip.nodes.map((node) => {
    const made = { ...copy(node), id: names.get(node.id)! };
    for (const [target, source] of bindingsOf(made)) {
      // the value of a node that was not copied is still that of the one there
      if ("node" in source) made.bindings![target] = { node: names.get(source.node) ?? source.node };
    }
    if (node.kind === "output") {
      made.config.name = free(taken, node.config.name);
      taken.add(made.config.name);
    }
    return made;
  });
  const edges = clip.edges.map((edge) => ({
    ...copy(edge),
    id: newId("e"),
    from: { ...edge.from, node: names.get(edge.from.node)! },
    to: { ...edge.to, node: names.get(edge.to.node)! },
  }));
  const annotations = clip.annotations.map((item) => {
    const made = { ...copy(item), id: names.get(item.id)! };
    if (item.type === "comment") made.node = names.get(item.node!)!;
    else Object.assign(made, { position: moved(item.id), size: size(item.id) });
    return made;
  });
  const groups = clip.groups.map((group) => {
    const members = (list?: string[]) => (list ?? []).flatMap((id) => names.get(id) ?? []);
    const made: CanvasGroup = { ...copy(group), id: names.get(group.id)!, position: moved(group.id), size: size(group.id) };
    if (group.nodes) made.nodes = members(group.nodes);
    if (group.annotations) made.annotations = members(group.annotations);
    return made;
  });

  // in another workflow, those it does not have
  const declared = document.definition.parameters ?? [];
  const added = copy(clip.parameters.filter((item) => !declared.some((other) => other.id === item.id)));

  let result: WorkflowDocument = {
    ...document,
    definition: {
      ...document.definition,
      nodes: [...document.definition.nodes, ...nodes],
      edges: [...document.definition.edges, ...edges],
      ...(added.length ? { parameters: [...declared, ...added] } : {}),
    },
    presentation: {
      ...document.presentation,
      positions: {
        ...Object.fromEntries(Object.entries(itemBoxes(document))
          .filter(([id]) => document.definition.nodes.some((node) => node.id === id))
          .map(([id, box]) => [id, { x: box.x, y: box.y }])),
        ...Object.fromEntries(clip.nodes.map((node) => [names.get(node.id)!, moved(node.id)])),
      },
    },
  };
  if (annotations.length) result.presentation!.annotations = [...annotationsOf(document), ...annotations];
  if (groups.length) result.presentation!.groups = [...groupsOf(document), ...groups];

  const made = [
    ...groups.map((group) => group.id),
    ...nodes.map((node) => node.id),
    ...annotations.filter((item) => item.type !== "comment").map((item) => item.id),
  ];
  // what was not copied with a group joins the one it is put on
  const loose = made.filter((id) => !groups.some((group) => group.id === id) && !groupOf(result, id));
  for (const id of loose) result = applyGraphEdit(result, { type: "join-here", member: id });
  return { document: result, ids: made };
}
