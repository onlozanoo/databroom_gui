/** What to do when a node fails: try again, and what takes the place of its result. */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { ErrorRule, WorkflowNode } from "../../api/workflows";
import forms from "../../ui/forms.module.css";
import styles from "./PipelineBuilder.module.css";
import { TextField } from "../../ui/TextField";

const MAX_RETRIES = 10;
const MAX_WAIT_SECONDS = 300;
const DEFAULT_WAIT_SECONDS = 1;
const OWN_CODE = "custom_function";

const within = (max: number, whole: boolean) => (text: string) => {
  const value = Math.min(max, Math.max(0, Number(text.replace(",", ".")) || 0));
  return String(whole ? Math.round(value) : value);
};

/** Whether a node may run a function of the user: for a source, the steps of its dataset say it. */
function mayRunOwnCode(node: WorkflowNode): boolean {
  if (node.kind === "source") return true;
  if (node.kind === "custom") return node.config.operation === OWN_CODE;
  const steps = (node.config.pipeline as { steps?: { function?: string }[] } | undefined)?.steps;
  return node.kind === "subpipeline" && Boolean(steps?.some((step) => step.function === OWN_CODE));
}

export function FailureSettings({ node, inputs, final, onChange, alternative }: {
  node: WorkflowNode;
  /** It would say the same again, and nothing can go on with the table it refused. */
  final?: boolean;
  /** How many inputs it works on. */
  inputs: number;
  onChange: (change: ErrorRule) => void;
  /** The field that says which node gives the alternative. */
  alternative: ReactNode;
}) {
  const { t } = useTranslation();
  const rule = node.on_error ?? {};
  const fallback = rule.fallback ?? "stop";
  const own = mayRunOwnCode(node);
  return (
    <fieldset className={styles.failure}>
      <legend className={forms.label}>{t("pipeline.ifFails")}</legend>
      {/* no table can take the place of a value */}
      {node.kind !== "value" && <label className={forms.field}>
        <span className={forms.label}>{t("pipeline.fallback")}</span>
        <select
          className={forms.input}
          value={fallback}
          onChange={(event) => onChange({
            fallback: event.target.value === "stop" ? undefined : event.target.value as ErrorRule["fallback"],
          })}
        >
          <option value="stop">{t("pipeline.fallback_stop")}</option>
          {node.kind !== "source" && !final && (
            <option value="input">{t(inputs > 1 ? "pipeline.fallback_first" : "pipeline.fallback_input")}</option>
          )}
          <option value="connection">{t("pipeline.fallback_connection")}</option>
        </select>
      </label>}
      {fallback === "connection" && alternative}
      {fallback !== "stop" && <p className={forms.hint}>{t("pipeline.fallbackHint")}</p>}
      {!final && <TextField
        key={`retries ${node.id}`}
        label={t("pipeline.retries")}
        value={String(rule.retries ?? 0)}
        number={{ min: 0, max: MAX_RETRIES }}
        tidy={within(MAX_RETRIES, true)}
        onCommit={(value) => onChange({ retries: Number(value) })}
      />}
      {Boolean(rule.retries) && (
        <>
          <TextField
            key={`wait ${node.id}`}
            label={t("pipeline.waitSeconds")}
            value={String(rule.wait_seconds ?? DEFAULT_WAIT_SECONDS)}
            number={{ min: 0, max: MAX_WAIT_SECONDS, step: "any" }}
            tidy={within(MAX_WAIT_SECONDS, false)}
            onCommit={(value) => onChange({ wait_seconds: Number(value) })}
          />
          {own && (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={rule.safe_to_repeat === true}
                onChange={(event) => onChange({ safe_to_repeat: event.target.checked })}
              />
              <span>{t("pipeline.safeToRepeat")}</span>
            </label>
          )}
          <p className={forms.hint}>{t(own ? "pipeline.retriesHintOwn" : "pipeline.retriesHint")}</p>
        </>
      )}
    </fieldset>
  );
}
