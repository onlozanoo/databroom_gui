/** The complete runs of the workflow, kept with the project: what ran, how it went, what it read and what it wrote. */
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useForgetHistory, useRunHistory, type RunRecord } from "../../api/workflowRuns";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import { usedText } from "../../parameters/values";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import { formatSize } from "../../ui/format";
import { isWarned } from "./execution";
import type { NodeText } from "./nodeText";
import { decisionText, failedRounds, nameOf, notMet, warningTexts, type Named } from "./outcome";
import styles from "./Results.module.css";

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

export function RunHistory({ project, workflow, document, describe }: {
  project: string; workflow: string; document: WorkflowDocument; describe: (node: WorkflowNode) => NodeText;
}) {
  const { t, i18n } = useTranslation();
  const query = useRunHistory(project, workflow);
  const forget = useForgetHistory(project, workflow);
  const [asking, setAsking] = useState(false);
  if (query.isError) return <p role="alert" className={styles.problem}>{errorText(t, query.error)}</p>;
  if (!query.data) return <p role="status" className={styles.empty}>{t("common.loading")}</p>;
  if (!query.data.length) return <p className={styles.empty}>{t("pipeline.noHistory")}</p>;

  const seconds = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const names: Named = { document, describe };
  const named = (id: string) => nameOf(names, id);
  const what = (run: RunRecord) => t(`pipeline.ran_${run.scope}`, { names: run.targets.map(named).join(", ") });
  const details = (run: RunRecord) => [
    ...run.nodes.filter((node) => node.status === "failed")
      .map((node) => t("pipeline.nodeFailed", {
        name: named(node.node_id),
        message: node.code === "workflow_checks_failed" && node.checks
          ? t("rules.stopped", { names: notMet(t, node, names, "critical") }) : node.message ?? "",
      })),
    ...run.nodes.flatMap((node) => {
      const chose = decisionText(t, node, names);
      return chose ? [`${named(node.node_id)}: ${chose}`] : [];
    }),
    ...run.nodes.flatMap(({ node_id: id, rounds }) => (rounds
      ? [`${named(id)}: ${t("loops.roundsRan", { count: rounds.total, total: rounds.total })}${
        failedRounds(rounds) ? ` ${t("loops.roundsFailed", { count: failedRounds(rounds) })}` : ""}`] : [])),
    ...run.nodes.filter((node) => node.status === "success" && isWarned({ warnings: node.warnings }))
      .map((node) => `${named(node.node_id)}: ${warningTexts(t, node, names).join(" ")}`),
    ...(Object.keys(run.skipped_outputs ?? {}).length
      ? [t("flow.outputsSkipped", { names: Object.values(run.skipped_outputs!).join(", ") })] : []),
    ...run.nodes.flatMap((node) => (node.fallback
      ? [t("pipeline.nodeUsedInstead", { name: named(node.node_id), other: named(node.fallback.node) })] : [])),
    ...run.nodes.filter((node) => node.status === "success" && !node.fallback && node.failures.length > 0)
      .map((node) => t("pipeline.nodeRetried", { name: named(node.node_id), count: node.failures.length })),
  ];
  /** The version each step made from something of the project used. */
  const versions = (run: RunRecord) => run.nodes.flatMap(({ node_id, component }) => (component
    ? [t(`pipeline.ranVersion_${component.mode}`, {
      name: named(node_id), component: component.name ?? component.id, version: component.digest.slice(0, 8),
    })] : []));
  const read = (run: RunRecord) => [...new Map(Object.values(run.sources).flatMap((source) => source.files)
    .map((file) => [file.path, file])).values()];

  return (
    <>
      <div className={styles.historyHeader}>
        <p className={styles.basis}>{t("pipeline.historyIntro")}</p>
        <button type="button" className={buttons.button} onClick={() => setAsking(true)}>
          <Trash2 size={14} aria-hidden="true" />
          {t("pipeline.forgetHistory")}
        </button>
      </div>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("pipeline.historyTable")}>
        <table className={`${styles.table} ${styles.logs}`}>
          <thead>
            <tr>
              <th scope="col">{t("pipeline.startedColumn")}</th>
              <th scope="col">{t("pipeline.ranColumn")}</th>
              <th scope="col">{t("pipeline.stateColumn")}</th>
              <th scope="col">{t("pipeline.seconds")}</th>
              <th scope="col">{t("pipeline.readColumn")}</th>
              <th scope="col">{t("pipeline.writtenColumn")}</th>
              <th scope="col">{t("pipeline.details")}</th>
            </tr>
          </thead>
          <tbody>
            {query.data.map((run) => (
              <tr key={run.run_id}>
                <th scope="row">{new Date(run.started_at).toLocaleString(i18n.language)}</th>
                <td>
                  {what(run)}
                  {run.automatic && <div>{t("pipeline.byItself")}</div>}
                  {run.imported && <div>{t("pipeline.importedRun")}</div>}
                </td>
                <td>{t(`pipeline.state_${run.status === "success" && run.nodes.some(isWarned) ? "warned" : run.status}`)}</td>
                <td>{seconds.format(run.seconds)}</td>
                <td>
                  {read(run).map((file) => (
                    <div key={file.path} title={file.path}>
                      {fileName(file.path)}{file.bytes !== null && ` (${formatSize(file.bytes, i18n.language)})`}
                    </div>
                  ))}
                </td>
                <td className={styles.paths}>
                  {run.artifacts.map((made, index) => (
                    <div key={index} title={made.path}>
                      {made.dataset ? t("pipeline.madeDataset", { name: made.name }) : made.path}
                    </div>
                  ))}
                </td>
                <td>{[
                  ...details(run), ...versions(run),
                  ...(run.parameters?.length ? [t("parameters.ranWith", { values: usedText(t, run.parameters) })] : []),
                ].map((line, index) => <div key={index}>{line}</div>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {asking && (
        <Dialog
          open
          onOpenChange={(open) => !open && setAsking(false)}
          title={t("pipeline.forgetTitle")}
          footer={
            <>
              <button type="button" className={buttons.button} onClick={() => setAsking(false)}>{t("common.cancel")}</button>
              <button
                type="button"
                className={buttons.danger}
                disabled={forget.isPending}
                onClick={() => forget.mutate(undefined, { onSuccess: () => setAsking(false) })}
              >
                {t("pipeline.forgetHistory")}
              </button>
            </>
          }
        >
          <p>{t("pipeline.forgetBody")}</p>
          {forget.error ? <p role="alert" className={styles.problem}>{errorText(t, forget.error)}</p> : null}
        </Dialog>
      )}
    </>
  );
}
