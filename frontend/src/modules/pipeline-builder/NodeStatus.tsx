/** What a node is at, with an icon and words: never only a color. */
import {
  Ban, CircleAlert, CircleCheck, CircleDashed, CircleDot, CircleSlash, Clock, History, LoaderCircle, Replace, RotateCw, Split, TriangleAlert, type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { valueText } from "../../parameters/values";
import type { NodeInfo, NodeState } from "./execution";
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
  const rows = value === null ? run?.rows ?? null : null;
  return (
    <span className={styles.status} data-state={info.state}>
      <Icon size={12} aria-hidden="true" />
      <span>
        {t(`pipeline.state_${info.state}`)}
        {value !== null && ` · ${valueText(t, value)}`}
        {rows !== null && ` · ${t(run!.sample ? "pipeline.sampleRowCount" : "pipeline.rowCount", {
          count: rows, total: new Intl.NumberFormat(i18n.language).format(rows),
        })}`}
      </span>
    </span>
  );
}
