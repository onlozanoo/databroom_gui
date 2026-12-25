/** What a node is at, with an icon and words: never only a color. */
import {
  Ban, CircleAlert, CircleCheck, CircleDashed, CircleDot, CircleSlash, Clock, History, LoaderCircle, Replace, RotateCw, Split, TriangleAlert, type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { valueText } from "../../parameters/values";
import type { NodeInfo, NodeState } from "./execution";
import { failedRounds } from "./outcome";
import styles from "./Results.module.css";

const ICONS: Record<NodeState, LucideIcon> = {
  unconfigured: CircleDashed, ready: CircleDot, stale: History, queued: Clock, running: LoaderCircle, success: CircleCheck,
  failed: CircleAlert, blocked: Ban, cancelled: CircleSlash, retrying: RotateCw, fallback: Replace,
  skipped: Split, warned: TriangleAlert,
};

export function NodeStatus({ info }: { info: NodeInfo }) {
  const { t, i18n } = useTranslation();
  const Icon = ICONS[info.state];
  const { run } = info;
  const value = run?.status === "success" ? run.value ?? null : null;
  const rounds = run?.status === "success" ? run.rounds ?? null : null;
  const done = rounds ? rounds.ran.length - failedRounds(rounds) : 0;
  const rows = value === null && !rounds ? run?.rows ?? null : null;
  const number = new Intl.NumberFormat(i18n.language);
  return (
    <span className={styles.status} data-state={info.state}>
      <Icon size={12} aria-hidden="true" />
      <span>
        {t(`pipeline.state_${info.state}`)}
        {value !== null && ` · ${valueText(t, value)}`}
        {rows !== null && ` · ${t(run!.sample ? "pipeline.sampleRowCount" : "pipeline.rowCount", {
          count: rows, total: number.format(rows),
        })}`}
        {rounds && ` · ${t(done < rounds.total ? "loops.partCount" : "loops.roundCount", {
          count: rounds.total, total: number.format(rounds.total), done: number.format(done),
        })}`}
        {info.rounds && ` · ${t("loops.partCount", {
          count: info.rounds.total, total: number.format(info.rounds.total), done: number.format(info.rounds.done),
        })}`}
      </span>
    </span>
  );
}
