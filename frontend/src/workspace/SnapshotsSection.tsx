import { AlertTriangle, Camera, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useProject } from "../api/projects";
import { useSnapshotAction, type SnapshotAction } from "../api/snapshots";
import type { SnapshotEntry } from "../api/types";
import { errorText } from "../i18n/errors";
import panel from "../shell/SidePanel.module.css";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import styles from "./Workspace.module.css";

/**
 * Snapshots of the project: frozen states of datasets used by join / concat steps. Each one says where it
 * comes from and who uses it; an outdated one (its dataset changed, decision D4) can be updated, and the
 * update undone; a snapshot no step uses can be removed.
 */
export function SnapshotsSection() {
  const { t } = useTranslation();
  const project = useProject();
  const action = useSnapshotAction();
  const [removing, setRemoving] = useState<SnapshotEntry | null>(null);
  const state = project.data;
  const entries = state?.manifest.snapshots ?? [];
  const names = new Map((state?.manifest.datasets ?? []).map((item) => [item.id, item.name]));

  const run = (entry: SnapshotEntry, kind: SnapshotAction) => {
    action.reset();
    void action.run(entry.id, kind).then(() => setRemoving(null), () => undefined);
  };

  return (
    <section className={panel.section} aria-labelledby="ws-snapshots">
      <h2 id="ws-snapshots" className={panel.heading}>
        {t("workspace.snapshots")}
      </h2>
      {entries.length === 0 ? (
        <p className={panel.empty}>{t("workspace.empty")}</p>
      ) : (
        <ul className={styles.list} aria-label={t("workspace.snapshots")}>
          {entries.map((entry) => {
            const status = state?.snapshots?.[entry.id];
            const users = (status?.used_by ?? []).map((id) => names.get(id) ?? id);
            const origin = entry.origin?.dataset
              ? status?.origin_missing
                ? t("snapshots.originRemoved", { name: entry.origin.name ?? "" })
                : t("snapshots.origin", { name: names.get(entry.origin.dataset) ?? entry.origin.name ?? "" })
              : entry.origin?.pipeline
                ? t("snapshots.fromPipeline", { name: entry.origin.pipeline })
                : "";
            const details = [
              origin,
              t("snapshots.shape", { rows: entry.rows, columns: entry.columns }),
              users.length ? t("snapshots.usedBy", { names: users.join(", ") }) : t("snapshots.unused"),
            ].filter(Boolean);
            const canUpdate = Boolean(status?.outdated && !status.origin_missing);
            const canRevert = Boolean(state?.snapshot_undo?.[entry.id]);
            const inUse = users.length > 0;
            const problem = status?.error || status?.file_missing;
            return (
              <li key={entry.id} className={`${styles.item} ${styles.snapshot}`}>
                <div className={styles.snapshotBody} title={details.join("\n")}>
                  <span className={styles.snapshotName}>
                    <Camera size={14} aria-hidden="true" />
                    <span className={styles.itemName}>{entry.name}</span>
                    {entry.name !== entry.alias && <span className={styles.itemMeta}>{entry.alias}</span>}
                  </span>
                  <span className={styles.snapshotMeta}>{details.join(" · ")}</span>
                  {status?.outdated && (
                    <span className={styles.snapshotWarn}>
                      <AlertTriangle size={12} aria-hidden="true" />
                      {t("snapshots.outdated")}
                    </span>
                  )}
                  {problem && (
                    <span className={styles.snapshotWarn}>
                      <AlertTriangle size={12} aria-hidden="true" />
                      {status?.file_missing ? t("snapshots.fileMissing") : t("snapshots.changed")}
                    </span>
                  )}
                </div>
                {canUpdate && (
                  <button
                    type="button"
                    className={styles.smallIcon}
                    aria-label={t("snapshots.updateNamed", { name: entry.name })}
                    title={t("snapshots.update")}
                    disabled={action.isPending}
                    onClick={() => run(entry, "update")}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                  </button>
                )}
                {canRevert && (
                  <button
                    type="button"
                    className={styles.smallIcon}
                    aria-label={t("snapshots.revertNamed", { name: entry.name })}
                    title={t("snapshots.revert")}
                    disabled={action.isPending}
                    onClick={() => run(entry, "revert")}
                  >
                    <Undo2 size={14} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className={styles.smallIcon}
                  aria-label={t("snapshots.removeNamed", { name: entry.name })}
                  title={inUse ? t("snapshots.inUse") : t("snapshots.remove")}
                  disabled={inUse || action.isPending}
                  onClick={() => {
                    action.reset();
                    setRemoving(entry);
                  }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {action.isError && !removing && (
        <p role="alert" className={forms.error}>
          {errorText(t, action.error)}
        </p>
      )}
      {removing && (
        <Dialog
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t("snapshots.removeTitle", { name: removing.name })}
          description={t("snapshots.removeDescription")}
          footer={
            <>
              <button type="button" className={buttons.button} onClick={() => setRemoving(null)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className={buttons.danger}
                disabled={action.isPending}
                onClick={() => run(removing, "remove")}
              >
                {t("snapshots.remove")}
              </button>
            </>
          }
        >
          {action.isError && (
            <p role="alert" className={forms.error}>
              {errorText(t, action.error)}
            </p>
          )}
        </Dialog>
      )}
    </section>
  );
}
