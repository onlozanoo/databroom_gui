import { Link2, RefreshCw, TriangleAlert, Unlink, Workflow } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useUnlinkDataset } from "../../api/published";
import type { DatasetEntry } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { useLinkAbout, useRefreshLink, type WorkflowPlace } from "../../workspace/links";
import { EdgeNotice } from "./EdgeNotice";
import styles from "./EdgeNotice.module.css";

/**
 * At the right edge of a dataset that is the result of a workflow: where it comes from and whether it would be other
 * data now. Nothing changes until it is asked: updating it runs its own steps on the new data, and can be undone.
 */
export function LinkNotice({ dataset }: { dataset: DatasetEntry }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const about = useLinkAbout()(dataset);
  const refresh = useRefreshLink();
  const unlink = useUnlinkDataset();
  if (!about) return null;
  const busy = refresh.pending !== null || unlink.isPending;
  const error = refresh.error ?? (unlink.isError ? errorText(t, unlink.error) : null);
  const place: WorkflowPlace = { workflow: about.link.workflow, node: about.link.missing ? undefined : about.link.node };
  return (
    <EdgeNotice
      name={t("links.notice")}
      summary={t("links.summary", { state: t(`links.short_${about.state}`) })}
      icon={about.warns ? TriangleAlert : Link2}
      state={refresh.pending !== null ? "running" : error ? "failed" : undefined}
      status={refresh.pending !== null ? t("links.updating") : (error ?? undefined)}
    >
      {() => (
        <>
          <p className={styles.title}>{about.origin}</p>
          <p className={styles.text}>{about.text}</p>
          <div className={styles.actions}>
            {about.canRefresh && (
              <button type="button" className={buttons.button} disabled={busy} onClick={() => refresh.run(dataset.id)}>
                <RefreshCw size={14} aria-hidden="true" />
                {t(refresh.pending !== null ? "links.updating" : "links.update")}
              </button>
            )}
            {about.link.missing !== "workflow" && (
              <button
                type="button"
                className={buttons.button}
                onClick={() => void navigate("/m/pipeline-builder", { state: place })}
              >
                <Workflow size={14} aria-hidden="true" />
                {t("links.openWorkflow")}
              </button>
            )}
            <button type="button" className={buttons.button} disabled={busy} onClick={() => unlink.mutate(dataset.id)}>
              <Unlink size={14} aria-hidden="true" />
              {t("links.unlink")}
            </button>
          </div>
          <p className={styles.text}>{t("links.unlinkHint")}</p>
          {error && <p className={styles.error}>{error}</p>}
        </>
      )}
    </EdgeNotice>
  );
}
