/** What a workflow may use (memory, disk, branches at once) and where the results of its nodes may be kept. */
import { useTranslation } from "react-i18next";

import { MAX_MB, MAX_PARALLEL, useResources, type Resources } from "../../api/resources";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import { Dialog } from "../../ui/Dialog";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { numberWithin } from "../../ui/numbers";
import { TextField } from "../../ui/TextField";
import { HelpLink } from "../../wiki/HelpLink";
import styles from "./PipelineBuilder.module.css";

export const CACHE_POLICIES = ["auto", "memory", "disk", "off"] as const;
export type CachePolicy = (typeof CACHE_POLICIES)[number];
type Execution = NonNullable<WorkflowDocument["execution"]>;
type Limits = Partial<Record<keyof Resources, number | null>>;

const LIMITS = [
  { key: "memory_mb", min: 0, max: MAX_MB },
  { key: "disk_mb", min: 0, max: MAX_MB },
  { key: "parallel", min: 1, max: MAX_PARALLEL },
] as const;

const isPolicy = (value: unknown): value is CachePolicy => CACHE_POLICIES.includes(value as CachePolicy);
export const cachePolicyOf = (document: WorkflowDocument): CachePolicy =>
  (isPolicy(document.execution?.cache_policy) ? document.execution.cache_policy : "auto");

/** ``execution`` with one limit of its own, or without it when ``value`` is empty. */
export function withLimit(execution: Execution | undefined, key: keyof Resources, value: string): Execution {
  const { limits, ...rest } = execution ?? {};
  const { [key]: _, ...others } = (limits ?? {}) as Limits;
  const now = value === "" ? others : { ...others, [key]: Number(value) };
  return Object.keys(now).length ? { ...rest, limits: now } : rest;
}

export function ResourcesDialog({ document, onChange, onClose }: {
  document: WorkflowDocument;
  onChange: (change: (execution: Execution | undefined) => Execution) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const general = useResources();
  const own = (document.execution?.limits ?? {}) as Limits;
  const policy = cachePolicyOf(document);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipeline.resourcesTitle")}
      help={<HelpLink topic="dialog.resources" about={t("pipeline.resourcesTitle")} apart />}
      footer={<button type="button" className={buttons.primary} onClick={onClose}>{t("common.close")}</button>}
    >
      <p className={`${forms.hint} ${styles.explained}`}>{t("pipeline.resourcesIntro")}</p>
      <div className={styles.explained}>
        {LIMITS.map(({ key, min, max }) => (
          <TextField
            key={key}
            label={t(`resources.${key}`)}
            value={own[key] == null ? "" : String(own[key])}
            number={{ min, max }}
            placeholder={general.data ? t("pipeline.generalLimit", { value: general.data[key] }) : undefined}
            tidy={numberWithin(min, max)}
            onCommit={(value) => onChange((execution) => withLimit(execution, key, value))}
          />
        ))}
        <p className={forms.hint}>{t("pipeline.resourcesHint")}</p>
      </div>
      <div className={styles.explained}>
        <label className={forms.field}>
          <span className={forms.label}>{t("pipeline.cacheOfWorkflow")}</span>
          <select
            className={forms.input}
            value={policy}
            onChange={(event) => onChange((execution) => ({ ...execution, cache_policy: event.target.value }))}
          >
            {CACHE_POLICIES.map((item) => <option key={item} value={item}>{t(`pipeline.cache_${item}`)}</option>)}
          </select>
        </label>
        <p className={forms.hint}>{t(`pipeline.cacheHelp_${policy}`)}</p>
      </div>
      {general.error && <p role="alert" className={forms.error}>{errorText(t, general.error)}</p>}
    </Dialog>
  );
}

export function NodeCacheField({ node, document, onChange }: {
  node: WorkflowNode;
  document: WorkflowDocument;
  /** ``undefined``: the one of the workflow. */
  onChange: (policy: CachePolicy | undefined) => void;
}) {
  const { t } = useTranslation();
  const own = isPolicy(node.cache) ? node.cache : undefined;
  return (
    <div className={styles.explained}>
      <label className={forms.field}>
        <span className={forms.label}>{t("pipeline.cache")}</span>
        <select
          className={forms.input}
          value={own ?? ""}
          onChange={(event) => onChange((event.target.value || undefined) as CachePolicy | undefined)}
        >
          <option value="">{t("pipeline.cacheInherit", { policy: t(`pipeline.cache_${cachePolicyOf(document)}`) })}</option>
          {CACHE_POLICIES.map((item) => <option key={item} value={item}>{t(`pipeline.cache_${item}`)}</option>)}
        </select>
      </label>
      {own && <p className={forms.hint}>{t(`pipeline.cacheHelp_${own}`)}</p>}
    </div>
  );
}
