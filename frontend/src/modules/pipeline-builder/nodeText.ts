/** The words for a node, its ports and its problems. */
import type { TFunction } from "i18next";

import { ApiError } from "../../api/client";
import type { Operation } from "../../api/types";
import type { GraphIssue, WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText } from "../../i18n/errors";

export interface NodeText {
  title: string;
  subtitle: string;
  /** Something the graph does not say: a source without its dataset, or code nobody confirmed here. */
  warning?: string;
}

const KINDS = ["source", "operation", "combine", "validation", "custom", "subpipeline", "output"];
const PORTS = ["input", "inputs", "left", "right", "result", "dataset", "fallback"];

export const kindText = (t: TFunction, kind: string) => (KINDS.includes(kind) ? t(`pipeline.kind_${kind}`) : kind);

export const portText = (t: TFunction, port: string) =>
  PORTS.includes(port) ? t(`pipeline.port_${port}`) : port.replace(/^ref:/, "");

/** The name of the function or the macro of a custom node. */
function carriedName(node: WorkflowNode): string {
  const kwargs = (node.config.kwargs ?? {}) as { name?: unknown; definition?: { title?: string; name?: string } | null };
  return String(kwargs.name ?? (kwargs.definition?.title || kwargs.definition?.name) ?? "");
}

export function nodeText(
  t: TFunction, node: WorkflowNode, operations: Operation[], datasets: string[],
  /** The nodes with code this computer has not confirmed. */
  untrusted: ReadonlySet<string> = new Set(),
): NodeText {
  if (node.kind === "source") {
    const name = String(node.config.source ?? "");
    const missing = !datasets.includes(name);
    return {
      title: name || t("pipeline.noDataset"),
      subtitle: kindText(t, node.kind),
      warning: missing ? t("pipeline.datasetMissing", { name }) : undefined,
    };
  }
  if (node.kind === "output") return { title: String(node.config.name || t("pipeline.noName")), subtitle: kindText(t, node.kind) };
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
  let message = issue.message;
  for (const node of document.definition.nodes) message = message.split(`'${node.id}'`).join(`'${describe(node).title}'`);
  return errorText(t, new ApiError(message, 422, issue.code));
}
