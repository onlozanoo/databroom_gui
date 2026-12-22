/** The words for a node, its ports and its problems. */
import type { TFunction } from "i18next";

import { ApiError } from "../../api/client";
import type { Operation } from "../../api/types";
import type { GraphIssue, WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText } from "../../i18n/errors";

export interface NodeText {
  title: string;
  subtitle: string;
  /** Something Core cannot see: the dataset of a source is not in the project. */
  warning?: string;
}

const KINDS = ["source", "operation", "combine", "validation", "subpipeline", "output"];
const PORTS = ["input", "inputs", "left", "right", "result", "dataset"];

export const kindText = (t: TFunction, kind: string) => (KINDS.includes(kind) ? t(`pipeline.kind_${kind}`) : kind);

export const portText = (t: TFunction, port: string) =>
  PORTS.includes(port) ? t(`pipeline.port_${port}`) : port.replace(/^ref:/, "");

export function nodeText(
  t: TFunction, node: WorkflowNode, operations: Operation[], datasets: string[],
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
  const id = typeof node.config.operation === "string" ? node.config.operation : "";
  const title = operations.find((operation) => operation.name === id)?.title ?? (id || kindText(t, node.kind));
  return { title, subtitle: kindText(t, node.kind) };
}

/** Core names nodes by their id: an issue is shown with the names the user sees. */
export function issueText(
  t: TFunction, issue: GraphIssue, document: WorkflowDocument, describe: (node: WorkflowNode) => NodeText,
): string {
  let message = issue.message;
  for (const node of document.definition.nodes) message = message.split(`'${node.id}'`).join(`'${describe(node).title}'`);
  return errorText(t, new ApiError(message, 422, issue.code));
}
