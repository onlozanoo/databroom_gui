/** The words for a node, its ports and its problems. */
import type { TFunction } from "i18next";

import { ApiError } from "../../api/client";
import type { DatasetEntry, Operation } from "../../api/types";
import type { GraphIssue, WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import { isFrozen } from "./graphAdapter";

export interface NodeText {
  title: string;
  subtitle: string;
  /** Something the graph does not say: a source without its dataset, or code nobody confirmed here. */
  warning?: string;
}

const KINDS = ["source", "operation", "combine", "validation", "custom", "subpipeline", "value", "output"];
const PORTS = ["input", "inputs", "left", "right", "result", "dataset", "fallback", "value"];

export const kindText = (t: TFunction, kind: string) => (KINDS.includes(kind) ? t(`pipeline.kind_${kind}`) : kind);

export const portText = (t: TFunction, port: string) =>
  PORTS.includes(port) ? t(`pipeline.port_${port}`) : port.replace(/^ref:/, "");

/** The name of the function or the macro of a custom node. */
function carriedName(node: WorkflowNode): string {
  const kwargs = (node.config.kwargs ?? {}) as { name?: unknown; definition?: { title?: string; name?: string } | null };
  return String(kwargs.name ?? (kwargs.definition?.title || kwargs.definition?.name) ?? "");
}

/** The step of its dataset's history a source stays at, if it does not follow the last one. */
export function stepOf(node: WorkflowNode): string | null {
  const state = node.config.state as { step?: unknown } | string | null | undefined;
  return state && typeof state === "object" ? String(state.step) : null;
}

export function nodeText(
  t: TFunction, node: WorkflowNode, operations: Operation[], datasets: Pick<DatasetEntry, "name" | "steps">[],
  /** The nodes with code this computer has not confirmed. */
  untrusted: ReadonlySet<string> = new Set(),
): NodeText {
  if (node.kind === "source") {
    const name = String(node.config.source ?? "");
    const dataset = datasets.find((item) => item.name === name);
    const step = stepOf(node);
    const warning = !dataset ? t("pipeline.datasetMissing", { name })
      : step !== null && !dataset.steps.some((item) => item.id === step) ? t("pipeline.stepGone") : undefined;
    // one that gives its snapshot needs neither
    return { title: name || t("pipeline.noDataset"), subtitle: kindText(t, node.kind), warning: isFrozen(node) ? undefined : warning };
  }
  if (node.kind === "output") return { title: String(node.config.name || t("pipeline.noName")), subtitle: kindText(t, node.kind) };
  if (node.kind === "value") {
    const { measure, column } = node.config as { measure?: string; column?: string };
    const label = typeof node.label === "string" ? node.label.trim() : "";
    const name = measure ? t(`pipeline.measure_${measure}`, { defaultValue: measure }) : kindText(t, node.kind);
    return { title: label || (column ? t("pipeline.measureOf", { measure: name, column }) : name), subtitle: kindText(t, node.kind) };
  }
  const id = node.kind === "custom" ? carriedName(node) : typeof node.config.operation === "string" ? node.config.operation : "";
  const label = typeof node.label === "string" ? node.label.trim() : "";
  const title = label || (operations.find((operation) => operation.name === id)?.title ?? (id || kindText(t, node.kind)));
  return {
    title, subtitle: kindText(t, node.kind),
    warning: untrusted.has(node.id) ? t("pipeline.notReviewed") : undefined,
  };
}

/** Core names nodes by their id: an issue is shown with the names the user sees. */
export function issueText(
  t: TFunction, issue: GraphIssue, document: WorkflowDocument, describe: (node: WorkflowNode) => NodeText,
): string {
  return nodeErrorText(t, new ApiError(issue.message, 422, issue.code, null, issue.details), document, describe);
}

/** The same for an answer of the server about a node. */
export function nodeErrorText(
  t: TFunction, error: ApiError, document: WorkflowDocument, describe: (node: WorkflowNode) => NodeText,
): string {
  let { message } = error;
  for (const node of document.definition.nodes) message = message.split(`'${node.id}'`).join(`'${describe(node).title}'`);
  return errorText(t, new ApiError(message, error.status, error.code, null, error.details));
}
