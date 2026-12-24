/** Which data a node gives: the snapshot it is frozen at, and the moment of its dataset's history a source takes. */
import { Camera, RefreshCw, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { DatasetEntry } from "../../api/types";
import type { SnapshotState, WorkflowNode } from "../../api/workflows";
import { useStepTitle } from "../../operations/titles";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { snapshotMark } from "./CanvasNodes";
import { stepOf } from "./nodeText";
import styles from "./PipelineBuilder.module.css";

/** A date and an hour as they are said, or a dash when it is not known. */
export function moment(value: string | null | undefined, language: string): string {
  const date = new Date(value ?? "");
  return Number.isNaN(date.getTime()) ? "–" : new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** What a panel needs to freeze the selected node. */
export interface Freezing {
  /** How its snapshot stands, when it is known. */
  state: SnapshotState | undefined;
  /** Neither it nor what it depends on has a problem. */
  can: boolean;
  /** It is being taken now. */
  busy: boolean;
  onTake: () => void;
}

export function NodeSnapshotField({ node, freezing, onRelease }: {
  node: WorkflowNode;
  freezing: Freezing;
  onRelease: () => void;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const { snapshot } = node;
  const { state, can, busy, onTake } = freezing;
  const mark = snapshotMark(state);
  return (
    <div className={styles.explained} role="group" aria-label={t("pipeline.snapshot")}>
      <span className={forms.label}>{t("pipeline.snapshot")}</span>
      {snapshot ? (
        <>
          <p className={styles.snapshotAbout}>
            {t("pipeline.snapshotAbout", {
              date: moment(snapshot.taken_at, i18n.language),
              rows: snapshot.rows === undefined ? "–" : number.format(snapshot.rows),
              columns: snapshot.columns === undefined ? "–" : number.format(snapshot.columns),
            })}
          </p>
          <p className={forms.hint}>{t("pipeline.snapshotHelp")}</p>
          {state && mark !== "kept" && <p className={styles.warning}>{t(`pipeline.snapshotWarning_${mark}`)}</p>}
          {state && mark === "kept" && (
            <p className={forms.hint}>{t(state.outdated === null ? "pipeline.snapshotUnknown" : "pipeline.snapshotCurrent")}</p>
          )}
        </>
      ) : <p className={forms.hint}>{t(can ? "pipeline.freezeHelp" : "pipeline.freezeNeeds")}</p>}
      <div className={styles.snapshotActions}>
        <button type="button" className={buttons.button} disabled={busy || (!snapshot && !can)} onClick={onTake}>
          {snapshot ? <RefreshCw size={14} aria-hidden="true" /> : <Camera size={14} aria-hidden="true" />}
          {t(busy ? "pipeline.freezing" : snapshot ? "pipeline.freezeAgain" : "pipeline.freeze")}
        </button>
        {snapshot && (
          <button type="button" className={buttons.button} disabled={busy} onClick={onRelease}>
            <Sun size={14} aria-hidden="true" />
            {t("pipeline.unfreeze")}
          </button>
        )}
      </div>
    </div>
  );
}

const STEP = "step:";

/** The moment of its dataset's history a source takes: the last one, a step, or the file without it. */
export function SourceState({ node, dataset, onChange }: {
  node: WorkflowNode;
  dataset: DatasetEntry;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const title = useStepTitle();
  const step = stepOf(node);
  const { state, ...config } = node.config;
  const known = step === null || dataset.steps.some((item) => item.id === step);
  const set = (value: string) => onChange(value === "" ? config
    : { ...config, state: value === "original" ? value : { step: value.slice(STEP.length) } });
  return (
    <div className={styles.explained}>
      <label className={forms.field}>
        <span className={forms.label}>{t("pipeline.sourceState")}</span>
        <select
          className={forms.input}
          value={step !== null ? STEP + step : state === "original" ? "original" : ""}
          onChange={(event) => set(event.target.value)}
        >
          <option value="">{t("pipeline.stateCurrent", { count: dataset.steps.length })}</option>
          <option value="original">{t("pipeline.stateOriginal")}</option>
          {dataset.steps.map((item, index) => (
            <option key={item.id} value={STEP + item.id}>{t("pipeline.stateAfter", { number: index + 1, title: title(item) })}</option>
          ))}
          {!known && <option value={STEP + step}>{t("pipeline.stateGone")}</option>}
        </select>
      </label>
      {step !== null && <p className={forms.hint}>{t("pipeline.stateAfterHelp")}</p>}
    </div>
  );
}
