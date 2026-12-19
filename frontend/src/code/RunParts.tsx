import type { TFunction } from "i18next";
import { CircleCheck, CircleSlash, CircleX, LoaderCircle, Play, TimerOff } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { RunInfo } from "../api/types";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import workspace from "../workspace/Workspace.module.css";
import styles from "./Code.module.css";

/** "10 minutes", "1 hour": a time limit in words. */
export function limitText(t: TFunction, seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return t("runs.hours", { count: seconds / 3600 });
  if (seconds >= 60 && seconds % 60 === 0) return t("runs.minutes", { count: seconds / 60 });
  return t("runs.seconds", { count: seconds });
}

/** How a run is going or ended: an icon and a sentence (never only a color). */
export function RunStatusText({ run }: { run: RunInfo }) {
  const { t, i18n } = useTranslation();
  const elapsed = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(run.elapsed);
  const parts: Record<RunInfo["status"], { icon: typeof Play; text: string; warn: boolean }> = {
    running: { icon: LoaderCircle, text: t("runs.status_running", { elapsed }), warn: false },
    succeeded: { icon: CircleCheck, text: t("runs.status_succeeded", { elapsed }), warn: false },
    failed: { icon: CircleX, text: t("runs.status_failed", { code: run.exit_code, elapsed }), warn: true },
    cancelled: { icon: CircleSlash, text: t("runs.status_cancelled", { elapsed }), warn: true },
    timed_out: { icon: TimerOff, text: t("runs.status_timed_out", { limit: limitText(t, run.timeout) }), warn: true },
  };
  const { icon: Icon, text, warn } = parts[run.status];
  return (
    <span className={warn ? `${styles.runStatus} ${styles.runWarn}` : styles.runStatus} data-status={run.status}>
      <Icon size={14} aria-hidden="true" className={run.status === "running" ? styles.spin : undefined} />
      {text}
    </span>
  );
}

interface TrustDialogProps {
  name: string;
  path: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Asked before the first run of a script on this computer (and again when its file changed outside the app):
 * running it runs code with the user's permissions. The run button stays disabled until the box is checked.
 */
export function TrustDialog({ name, path, pending, onCancel, onConfirm }: TrustDialogProps) {
  const { t } = useTranslation();
  const [checked, setChecked] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title={t("runs.trustTitle", { name })}
      description={t("runs.trustBody")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button type="button" className={buttons.primary} disabled={!checked || pending} onClick={onConfirm}>
            <Play size={14} aria-hidden="true" />
            {t("runs.run")}
          </button>
        </>
      }
    >
      <p className={forms.label}>{t("runs.trustFile")}</p>
      <p className={`${forms.hint} ${forms.path}`}>{path}</p>
      <p className={forms.hint}>{t("runs.trustRemember")}</p>
      <label className={workspace.check}>
        <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
        <span>{t("runs.trustCheck")}</span>
      </label>
    </Dialog>
  );
}
