/** The words for a node, its ports and its problems. */
import type { TFunction } from "i18next";

import { ApiError } from "../../api/client";
import { kindText, nodeTitle } from "../../code/nodeTitle";
import type { DatasetEntry, Operation } from "../../api/types";
import type { GraphIssue, WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import { valueText } from "../../parameters/values";
import { ASSERT, caseOf, casesOf, IF, OTHER, rulesOf, SELECT, SWITCH, switchMode } from "./decisions";
import { isFrozen } from "./graphAdapter";
import {
  bodyOf, COLLECTION, collectedAs, FOR_EACH, givenBy, LOOP_INPUT, OUT, overOf, SHOW, shownRows, SUMMARY, tableOf,
} from "./loops";

export { kindText };

export interface NodeText {
  title: string;
  subtitle: string;
  /** Something the graph does not say: a source without its dataset, or code nobody confirmed here. */
  warning?: string;
}

const PORTS = ["input", "inputs", "left", "right", "result", "dataset", "fallback", "value", "true", "false", OTHER, "data", "report"];

export const portText = (t: TFunction, port: string) =>
  PORTS.includes(port) ? t(`pipeline.port_${port}`) : port === SUMMARY ? t("loops.summary") : port.replace(/^(ref|table):/, "");

/** What a case is called: its name, or what it looks for. */
export function caseText(t: TFunction, node: WorkflowNode, id: string): string {
  const cases = casesOf(node);
  const item = cases.find((other) => other.id === id);
  if (!item) return t("flow.caseGone");
  if (item.label?.trim()) return item.label.trim();
  const said = switchMode(node) === "value" ? (item.values ?? []).map((value) => valueText(t, value)).join(", ") : item.condition?.trim();
  return said || t("flow.caseNumber", { number: cases.indexOf(item) + 1 });
}

/** The name of an output of a node: that of its case, when it has cases, or of what gives it inside a loop. */
export const outputText = (t: TFunction, node: WorkflowNode | undefined, port: string): string => {
  if (port.startsWith(OUT)) {
    const inner = node && givenBy(node, port);
    return inner ? String(inner.config.name || t("pipeline.noName")) : t("loops.outputGone");
  }
  if (!port.startsWith("case:")) return portText(t, port);
  const item = node && caseOf(node, port);
  return node && item ? caseText(t, node, item.id) : t("flow.caseGone");
};

/** The step of its dataset's history a source stays at, if it does not follow the last one. */
export function stepOf(node: WorkflowNode): string | null {
  const state = node.config.state as { step?: unknown } | string | null | undefined;
  return state && typeof state === "object" ? String(state.step) : null;
}

/** What a node that chooses or checks does, in one line. */
function decisionText(t: TFunction, node: WorkflowNode): string {
  if (node.kind === IF) return String(node.config.condition ?? "").trim() || t("flow.noCondition");
  if (node.kind === SWITCH) return t(`flow.mode_${switchMode(node)}`);
  if (node.kind === SELECT) return t(node.config.optional === true ? "flow.selectOptional" : "flow.selectHint");
  return t("rules.count", { count: rulesOf(node).length });
}

/** What a loop goes over, in one line. */
export function overText(t: TFunction, node: WorkflowNode): string {
  const over = overOf(node);
  if (over.kind === "values") return t("loops.eachValue", { count: over.values.length });
  if (over.kind === "tables") return t("loops.eachTable");
  return over.column ? t("loops.eachGroup", { column: over.column }) : t("loops.noColumn");
}

/** What a loop does, and the nodes that say what goes in and out of it, or that show something, in one line. */
function loopNodeText(t: TFunction, node: WorkflowNode): string {
  if (node.kind === FOR_EACH) return overText(t, node);
  if (node.kind === LOOP_INPUT) return tableOf(node) === null ? kindText(t, node.kind) : t("loops.sameInAll");
  if (node.kind === COLLECTION) return t(`loops.gathered_${collectedAs(node)}`);
  const said = String(node.config.text ?? "").trim().split("\n")[0];
  return said || (shownRows(node) ? t("loops.showsRows", { count: shownRows(node) }) : t("loops.showsNothing"));
}

/** The kinds that ``loopNodeText`` is about. */
const OF_LOOPS: ReadonlySet<string> = new Set([FOR_EACH, LOOP_INPUT, COLLECTION, SHOW]);
const DECIDES: ReadonlySet<string> = new Set([IF, SWITCH, SELECT, ASSERT]);
/** How many nodes a loop has inside. */
export const insideText = (t: TFunction, node: WorkflowNode): string => t("loops.nodesInside", { count: bodyOf(node).nodes.length });

/** The file that a source reads by itself, when the project has no dataset with its name. */
export function ownFile(node: WorkflowNode): string | null {
  const path = node.kind === "source" ? (node.config.definition as { path?: unknown } | undefined)?.path : null;
  return typeof path === "string" ? path : null;
}

export function nodeText(
  t: TFunction, node: WorkflowNode, operations: Operation[], datasets: Pick<DatasetEntry, "name" | "steps">[],
  /** The nodes with code this computer has not confirmed. */
  untrusted: ReadonlySet<string> = new Set(),
): NodeText {
  const title = nodeTitle(t, node, operations);
  if (node.kind === "source") {
    const name = String(node.config.source ?? "");
    const dataset = datasets.find((item) => item.name === name);
    const step = stepOf(node);
    const own = ownFile(node);
    const warning = !dataset ? own ? undefined : t("pipeline.datasetMissing", { name })
      : step !== null && !dataset.steps.some((item) => item.id === step) ? t("pipeline.stepGone") : undefined;
    // one that gives its snapshot needs neither
    return { title, subtitle: kindText(t, node.kind), warning: isFrozen(node) ? undefined : warning };
  }
  if (OF_LOOPS.has(node.kind)) return { title, subtitle: loopNodeText(t, node) };
  if (DECIDES.has(node.kind)) return { title, subtitle: decisionText(t, node) };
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
