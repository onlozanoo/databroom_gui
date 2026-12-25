/** What each rule of an ``assert`` gave in a run, and the rows that do not meet the one that is picked. */
import { ArrowLeft, CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useFailingRows, type CheckResult, type NodeRun, type Severity, type WorkflowRun } from "../../api/workflowRuns";
import type { WorkflowNode } from "../../api/workflows";
import { limitText } from "../../operations/rules/rules";
import { valueText } from "../../parameters/values";
import buttons from "../../ui/buttons.module.css";
import { checkName } from "./outcome";
import styles from "./Results.module.css";
import { PAGE, RowsTable } from "./RowsTable";

const ICONS: Record<Severity, LucideIcon> = { critical: CircleAlert, warning: TriangleAlert, info: Info };

export function CheckResults({ project, workflow, run, result, node }: {
  project: string; workflow: string; run: WorkflowRun; result: NodeRun;
  /** The one that has the rules, as it is now. */
  node: WorkflowNode;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  /** The rule whose rows were seen last: the focus goes back to it. */
  const seen = useRef<string | null>(null);
  const checks = result.checks ?? [];
  const keyOf = (check: CheckResult) => `${check.check} ${check.columns}`;
  const picked = checks.find((check) => keyOf(check) === open);
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const wrong = checks.filter((check) => !check.passed).length;
  // the rules may be others since then
  const current = result.stale ? undefined : node;
  const outcome = ({ passed, severity }: CheckResult) => {
    const Icon = passed || !severity ? CircleCheck : ICONS[severity];
    const words = passed || !severity ? "rules.met" : severity === "critical" && run.mode === "preview" ? "rules.notMet_would" : `rules.notMet_${severity}`;
    return (
      <span className={styles.outcome} data-severity={passed ? undefined : severity ?? undefined}>
        <Icon size={14} aria-hidden="true" />
        {t(words)}
      </span>
    );
  };
  const failed = (check: CheckResult) => check.n_failed !== null && check.n_rows !== null && t("rules.failedOf", {
    failed: number.format(check.n_failed), total: number.format(check.n_rows), percentage: number.format(check.pct_failed ?? 0),
  });
  if (picked) {
    return (
      <FailingRows
        key={`${run.run_id} ${open}`}
        project={project}
        workflow={workflow}
        run={run.run_id}
        node={result.node_id}
        check={picked}
        name={checkName(t, picked, current)}
        about={<>{outcome(picked)} <span className={styles.basis}>{failed(picked)}</span></>}
        onBack={() => {
          seen.current = open;
          setOpen(null);
        }}
      />
    );
  }
  return (
    <>
      <p className={styles.basis} role="status">
        {wrong ? t("rules.summaryWrong", { count: wrong, total: checks.length }) : t("rules.summaryMet", { count: checks.length })}
      </p>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("rules.results")}>
        <table className={`${styles.table} ${styles.logs}`}>
          <thead>
            <tr>
              <th scope="col">{t("rules.rule")}</th>
              <th scope="col">{t("rules.columns")}</th>
              <th scope="col">{t("rules.result")}</th>
              <th scope="col">{t("rules.failedRows")}</th>
              <th scope="col">{t("rules.ifNotMet")}</th>
              <th scope="col">{t("pipeline.details")}</th>
            </tr>
          </thead>
          <tbody>
            {checks.map((check) => {
              const name = checkName(t, check, current);
              const key = keyOf(check);
              return (
                <tr key={key}>
                  <th scope="row" className={styles.ruleName}>
                    {check.n_failed ? (
                      <button
                        type="button"
                        ref={(button) => {
                          if (!button || seen.current !== key) return;
                          seen.current = null;
                          button.focus();
                        }}
                        className={styles.link}
                        title={t("rules.showRows")}
                        onClick={() => setOpen(key)}
                      >
                        {name}
                      </button>
                    ) : name}
                  </th>
                  <td>{check.columns}</td>
                  <td>{outcome(check)}</td>
                  <td>{failed(check)}</td>
                  <td>{limitText(t, check.limits)}</td>
                  <td>
                    {check.reason && <div>{check.reason}</div>}
                    {Object.entries(check.values).map(([target, value]) => <div key={target}>{`${target} = ${valueText(t, value)}`}</div>)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** They take the place of the rules: the panel is seldom high enough for both. */
function FailingRows({ project, workflow, run, node, check, name, about, onBack }: {
  project: string; workflow: string; run: string; node: string; check: CheckResult; name: string; about: ReactNode; onBack: () => void;
}) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const query = useFailingRows(project, workflow, run, node, check, offset, PAGE);
  const onOffset = useCallback((to: number) => setOffset(to), []);
  const title = t("rules.rowsOf", { name });
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  return (
    <>
      <div className={styles.failing}>
        <button ref={back} type="button" className={buttons.button} onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" />
          {t("rules.hideRows")}
        </button>
        <h3>{title}</h3>
        {about}
      </div>
      <RowsTable
        query={query}
        offset={offset}
        onOffset={onOffset}
        label={title}
        again={<p className={styles.empty}>{t("rules.rowsNotKept")}</p>}
      />
    </>
  );
}
