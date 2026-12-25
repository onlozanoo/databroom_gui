/** What the nodes of a workflow are called, the same on its canvas and in its code. */
import type { TFunction } from "i18next";

import { ApiError } from "../api/client";
import type { Operation } from "../api/types";
import type { WorkflowDocument, WorkflowNode } from "../api/workflows";
import { errorText } from "../i18n/errors";

const KINDS = ["source", "operation", "combine", "validation", "custom", "subpipeline", "value", "output", "if", "switch", "select",
  "assert", "for_each", "loop_input", "collection", "show"];

export const kindText = (t: TFunction, kind: string) => (KINDS.includes(kind) ? t(`pipeline.kind_${kind}`) : kind);

/** The name of the function or the macro of a custom node. */
function carriedName(node: WorkflowNode): string {
  const kwargs = (node.config.kwargs ?? {}) as { name?: unknown; definition?: { title?: string; name?: string } | null };
  return String(kwargs.name ?? (kwargs.definition?.title || kwargs.definition?.name) ?? "");
}

/** The table that a node gives to every round of its loop, if it gives one. */
const TABLE = "table:";

/** The name of a node: the one it was given, or else what it does. */
export function nodeTitle(t: TFunction, node: WorkflowNode, operations: Operation[]): string {
  const { config, kind } = node;
  if (kind === "source") return String(config.source ?? "") || t("pipeline.noDataset");
  if (kind === "output" || kind === "collection") return String(config.name || t("pipeline.noName"));
  const label = typeof node.label === "string" ? node.label.trim() : "";
  if (label) return label;
  if (kind === "loop_input") {
    const input = typeof config.input === "string" ? config.input : "";
    return input.startsWith(TABLE) ? input.slice(TABLE.length) : t("loops.roundData");
  }
  if (kind === "value") {
    const { measure, column } = config as { measure?: string; column?: string };
    const name = measure ? t(`pipeline.measure_${measure}`, { defaultValue: measure }) : kindText(t, kind);
    return column ? t("pipeline.measureOf", { measure: name, column }) : name;
  }
  const id = kind === "custom" ? carriedName(node) : typeof config.operation === "string" ? config.operation : "";
  return operations.find((operation) => operation.name === id)?.title ?? (id || kindText(t, kind));
}

interface Body {
  nodes?: WorkflowNode[];
}

/** The nodes inside a loop. */
export const nodesInside = (node: WorkflowNode): WorkflowNode[] =>
  (node.kind === "for_each" ? (node.config.body as Body | undefined)?.nodes ?? [] : []);

/** The name of each node of a workflow by its id, and of those inside its loops (``inside``: the loop). */
export type Titles = (id: string, inside?: string | null) => string;

export function titlesOf(t: TFunction, document: WorkflowDocument, operations: Operation[]): Titles {
  const names = new Map<string, string>();
  for (const node of document.definition.nodes) {
    names.set(`|${node.id}`, nodeTitle(t, node, operations));
    for (const inner of nodesInside(node)) names.set(`${node.id}|${inner.id}`, nodeTitle(t, inner, operations));
  }
  const anywhere = new Map([...names].reverse().map(([key, name]) => [key.slice(key.indexOf("|") + 1), name]));
  return (id, inside = null) => names.get(`${inside ?? ""}|${id}`) ?? anywhere.get(id) ?? id;
}

/** Core names the nodes by their id: ``message`` with the names the user sees. */
export function withTitles(message: string, document: WorkflowDocument, titles: Titles): string {
  let said = message;
  const nodes = document.definition.nodes.flatMap((node) => [
    { id: node.id, inside: null as string | null }, ...nodesInside(node).map((inner) => ({ id: inner.id, inside: node.id })),
  ]);
  for (const { id, inside } of nodes) said = said.split(`'${id}'`).join(`'${titles(id, inside)}'`);
  return said;
}

/** An answer of the server about a workflow, with those names. */
export const errorWithTitles = (t: TFunction, error: unknown, document: WorkflowDocument, titles: Titles): string =>
  errorText(t, error instanceof ApiError
    ? new ApiError(withTitles(error.message, document, titles), error.status, error.code, error.path, error.details) : error);
