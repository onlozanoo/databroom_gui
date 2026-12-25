/** What a run says of the nodes that choose, check or join branches, in words. */
import type { TFunction } from "i18next";

import type { CheckResult, NodeRun, Severity } from "../../api/workflowRuns";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { ruleText } from "../../operations/rules/rules";
import { valueText } from "../../parameters/values";
import { rulesOf } from "./decisions";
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

type Told = Pick<NodeRun, "node_id" | "status" | "values" | "decision" | "omitted_by" | "branches" | "checks" | "warnings">;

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
  return t(run.status === "skipped" ? "flow.skippedBy" : "flow.shownAnyway", {
    decision: nameOf(named, omitted.node), port: outputText(t, nodeIn(named, omitted.node), omitted.port),
  });
}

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
  for (const { code, message } of run.warnings ?? []) {
    notes.push(code === "decided_on_sample" ? t("flow.decidedOnSample")
      : code === "check_warning" ? t("rules.warned", { names: notMet(t, run, named, "warning") })
      : code === "checks_failed" ? t("rules.wouldStop", { names: notMet(t, run, named, "critical") }) : message);
  }
  return notes.filter((note): note is string => Boolean(note));
}
