/** What a run says of the nodes that choose, check or join branches, in words. */
import type { TFunction } from "i18next";

import type { CheckResult, NodeRun, RoundRun, Severity, Warning } from "../../api/workflowRuns";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { ruleText } from "../../operations/rules/rules";
import { valueText } from "../../parameters/values";
import { rulesOf } from "./decisions";
import { FOR_EACH, viewOf } from "./loops";
import { outputText, type NodeText } from "./nodeText";

/** Where the names of the nodes come from. */
export interface Named {
  document: WorkflowDocument;
  describe: (node: WorkflowNode) => NodeText;
}

const nodeIn = ({ document }: Named, id: string) => document.definition.nodes.find((node) => node.id === id);

/** What a node is called; its id when it is not there any more. */
export function nameOf(named: Named, id: string): string {
  const node = nodeIn(named, id);
  return node ? named.describe(node).title : id;
}

/** The names of what is inside a loop. */
export const insideOf = (named: Named, loop: string): Named => ({ ...named, document: viewOf(named.document, loop) ?? named.document });

/** Why a round failed: which node inside and what it says, with the names the user sees. ``inner``: of the inside. */
export function roundFailure(t: TFunction, round: Pick<RoundRun, "node" | "message" | "checks">, inner: Named): string {
  let message = round.message ?? "";
  for (const node of inner.document.definition.nodes) message = message.split(`'${node.id}'`).join(`'${inner.describe(node).title}'`);
  if (round.node && round.checks?.length) {
    message = t("rules.stopped", { names: notMet(t, { node_id: round.node, checks: round.checks }, inner, "critical") });
  }
  return round.node ? t("loops.failedIn", { name: nameOf(inner, round.node), message }) : message;
}

/** How many of the rounds of a loop failed, in a run or in its record. */
export const failedRounds = (rounds: { failed?: number; ran?: { status: string }[] } | null | undefined): number =>
  rounds?.failed ?? rounds?.ran?.filter((round) => round.status === "failed").length ?? 0;

/** The name of a rule, or what it asks for when it has none. ``node``: the one that has it, as it is now. */
export function checkName(t: TFunction, check: CheckResult, node: WorkflowNode | undefined): string {
  const rule = node && rulesOf(node)[check.check];
  if (!rule || rule.name || rule.type !== check.type) return check.name;
  return ruleText(t, check.columns ? { ...rule, column: undefined, columns: [check.columns] } : rule);
}

/** The names of the rules that were not met, with that severity. */
export const notMet = (t: TFunction, run: Pick<NodeRun, "node_id" | "checks">, named: Named, severity: Severity): string =>
  (run.checks ?? []).filter((check) => !check.passed && check.severity === severity)
    .map((check) => checkName(t, check, nodeIn(named, run.node_id))).join(", ");

type Told = Pick<NodeRun, "node_id" | "status" | "values" | "decision" | "omitted_by" | "branches" | "checks" | "warnings">
  & { rounds?: (Parameters<typeof failedRounds>[0] & { total: number }) | null };

/** What was chosen, with what, and what else could have been. */
export function decisionText(t: TFunction, run: Told, named: Named): string | null {
  if (!run.decision) return null;
  const node = nodeIn(named, run.node_id);
  const output = (port: string) => outputText(t, node, port);
  const values = Object.entries(run.values ?? {}).map(([name, value]) => (
    name === "value" ? valueText(t, value) : `${name} = ${valueText(t, value)}`)).join(", ");
  const chose = t(values ? "flow.choseWith" : "flow.chose", { port: output(run.decision.port), values });
  return run.decision.also.length
    ? `${chose} ${t("flow.alsoMet", { names: run.decision.also.map(output).join(", ") })}` : chose;
}

/** Why a branch did not run, or would not with all the data. */
export function omittedText(t: TFunction, run: Told, named: Named): string | null {
  const { omitted_by: omitted } = run;
  if (!omitted) return run.status === "skipped" ? t("flow.skippedNoBranch") : null;
  const giver = nodeIn(named, omitted.node);
  if (giver?.kind === FOR_EACH) {
    return t("loops.nothingFrom", { loop: nameOf(named, omitted.node), name: outputText(t, giver, omitted.port) });
  }
  return t(run.status === "skipped" ? "flow.skippedBy" : "flow.shownAnyway", {
    decision: nameOf(named, omitted.node), port: outputText(t, nodeIn(named, omitted.node), omitted.port),
  });
}

/** What the nodes inside a loop warn of, with the rounds they are of. */
function warnedInside(t: TFunction, { code, node, rounds }: Warning, inner: Named): string | null {
  const text = code === "decided_on_sample" ? t("flow.decidedOnSample")
    : code === "check_warning" ? t("loops.someWarn")
    : code === "checks_failed" ? t("loops.someWouldStop") : null;
  if (!text || !node || !rounds) return null;
  const values = rounds.values.map((value) => valueText(t, value)).join(", ") + (rounds.count > rounds.values.length ? "…" : "");
  return t("loops.warnedIn", { name: nameOf(inner, node), count: rounds.count, values, text });
}

/** What a node warns of although it went well. */
export const warningTexts = (t: TFunction, run: Pick<NodeRun, "node_id" | "checks" | "warnings">, named: Named): string[] =>
  (run.warnings ?? []).map((warning) => {
    const { code, message } = warning;
    return warning.node ? warnedInside(t, warning, insideOf(named, run.node_id)) ?? message
      : code === "decided_on_sample" ? t("flow.decidedOnSample")
      : code === "round_not_found" ? t("loops.roundNotFound")
      : code === "check_warning" ? t("rules.warned", { names: notMet(t, run, named, "warning") })
      : code === "checks_failed" ? t("rules.wouldStop", { names: notMet(t, run, named, "critical") }) : message;
  });

/** Everything a run says of a node because of a decision or a rule. */
export function outcomeNotes(t: TFunction, run: Told, named: Named): string[] {
  const notes = [decisionText(t, run, named), omittedText(t, run, named)];
  if (run.branches && run.status === "success") {
    const names = (ids: string[]) => ids.map((id) => nameOf(named, id)).join(", ");
    notes.push(t("flow.branchesUsed", { count: run.branches.used.length, names: names(run.branches.used) }));
    if (run.branches.missing.length) {
      notes.push(t("flow.branchesMissing", { count: run.branches.missing.length, names: names(run.branches.missing) }));
    }
  }
  const failed = run.status === "success" ? failedRounds(run.rounds) : 0;
  if (failed) notes.push(t("loops.someFailed", { count: failed, total: run.rounds!.total }));
  notes.push(...warningTexts(t, run, named));
  return notes.filter((note): note is string => Boolean(note));
}
