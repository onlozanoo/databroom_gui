/** What the places results are saved in have in common. */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { WorkflowRun } from "../../api/workflowRuns";
import styles from "./Results.module.css";

/** Something of the run that can be saved. */
export interface Publishable {
  id: string;
  name: string;
  rows: number;
  /** A step of the workflow, not one of its results. */
  step: boolean;
}

/** One of the places results are saved in: its fields, and what to say once it is done. */
export interface Destination {
  hint: string;
  action: string;
  /** Saving takes the place of something. */
  replaces?: boolean;
  ready: boolean;
  pending: boolean;
  error: unknown;
  submit: (partial: boolean) => Promise<void>;
  fields: ReactNode;
  done?: ReactNode;
}

/** The nodes of a complete run that can be saved now: its results, and then ``selected``, when its rows are still there. */
export function publishableNodes(run: WorkflowRun, selected: string | null): string[] {
  const result = (id: string) => Number(id in run.outputs);
  return run.nodes
    .filter((node) => node.status === "success" && !node.stale
      && (node.node_id in run.outputs || (node.node_id === selected && node.kept !== null)))
    .map((node) => node.node_id)
    .sort((one, other) => result(other) - result(one));
}

/** What is saved, and whether it is. */
export function Chosen({ item, checked, onChange }: { item: Publishable; checked: boolean; onChange: (checked: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const rows = t("pipeline.rowCount", { count: item.rows, total: new Intl.NumberFormat(i18n.language).format(item.rows) });
  return (
    <label className={styles.output}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{item.step ? t("pipeline.selectedStep", { name: item.name }) : item.name} · {rows}</span>
    </label>
  );
}
