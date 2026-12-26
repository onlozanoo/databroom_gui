/** Save results of a complete run: in files, or as datasets of the project. */
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { WorkflowRun } from "../../api/workflowRuns";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { HelpLink } from "../../wiki/HelpLink";
import { useDatasets } from "./PublishDatasets";
import { useFiles } from "./PublishFiles";
import { publishableNodes, type Publishable } from "./publishable";
import styles from "./Results.module.css";

export function PublishDialog({ project, workflow, run, selected, onClose }: {
  project: string; workflow: string; run: WorkflowRun;
  /** The selected node, which can be saved as a dataset without being a result. */
  selected: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // the run it was opened with: a newer one does not change what is saved
  const [shown] = useState(run);
  const [items] = useState<Publishable[]>(() => publishableNodes(shown, selected?.id ?? null).map((id) => ({
    id,
    name: shown.outputs[id] ?? selected?.name ?? id,
    rows: shown.nodes.find((node) => node.node_id === id)?.rows ?? 0,
    step: !(id in shown.outputs),
  })));
  const results = items.filter((item) => !item.step);
  const [to, setTo] = useState<"files" | "datasets">(results.length ? "files" : "datasets");
  const partial = shown.status === "partial";
  const [accepted, setAccepted] = useState(false);
  const files = useFiles({ project, workflow, run: shown, items: results, onClose });
  const datasets = useDatasets({ workflow, run: shown, items, onClose });
  const { hint, action, replaces, ready, pending, error, submit, fields, done } = to === "files" ? files : datasets;
  const failure = error ? <p role="alert" className={forms.error}>{errorText(t, error)}</p> : null;

  if (done) {
    return (
      <Dialog
        open
        onOpenChange={(isOpen) => !isOpen && onClose()}
        title={t("pipeline.publishTitle")}
        help={<HelpLink topic="dialog.save-results" about={t("pipeline.publishTitle")} apart />}
        footer={<button type="button" className={buttons.primary} onClick={onClose}>{t("common.close")}</button>}
      >
        {done}
        {failure}
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(isOpen) => !isOpen && onClose()}
      title={t("pipeline.publishTitle")}
      help={<HelpLink topic="dialog.save-results" about={t("pipeline.publishTitle")} apart />}
      description={hint}
      width={760}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button
            type="button"
            className={replaces ? buttons.danger : buttons.primary}
            disabled={!ready || pending || (partial && !accepted)}
            onClick={() => void submit(partial)}
          >
            {action}
          </button>
        </>
      }
    >
      <fieldset className={styles.destination} disabled={pending}>
        <legend className={forms.label}>{t("pipeline.publishTo")}</legend>
        {(["files", "datasets"] as const).map((place) => (
          <label key={place} className={styles.output}>
            <input
              type="radio"
              name="publish-to"
              checked={to === place}
              disabled={place === "files" && !results.length}
              onChange={() => setTo(place)}
            />
            <span>{t(`pipeline.publishTo_${place}`)}</span>
          </label>
        ))}
      </fieldset>
      {partial && (
        <div className={styles.partial}>
          <p>{t("pipeline.publishPartial")}</p>
          <label className={styles.output}>
            <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
            <span>{t("pipeline.publishPartialAccept")}</span>
          </label>
        </div>
      )}
      {fields}
      {Object.keys(shown.skipped_outputs ?? {}).length > 0 && (
        <p className={forms.hint}>{t("flow.outputsNotPublished", { names: Object.values(shown.skipped_outputs!).join(", ") })}</p>
      )}
      {failure}
    </Dialog>
  );
}
