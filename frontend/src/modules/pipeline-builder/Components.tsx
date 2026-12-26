/** What a step was made from: the version it has, whether there is another one, and what would change with it. */
import { useQuery } from "@tanstack/react-query";
import { GitCompareArrows } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Operation } from "../../api/types";
import {
  useComponentVersions, type ComponentChange, type ComponentState, type FollowMode, type NodeComponent,
  type StepChange, type WorkflowDocument, type WorkflowNode,
} from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import { formatMoment } from "../../ui/format";
import forms from "../../ui/forms.module.css";
import { HelpLink } from "../../wiki/HelpLink";
import styles from "./Components.module.css";
import { issueText, type NodeText } from "./nodeText";
import panel from "./PipelineBuilder.module.css";
import { StepValues, stepTitle } from "./StepList";

const MODES: FollowMode[] = ["pinned", "live", "embedded"];

/** Put a node at another version of what it was made from, or make it follow it another way. */
export type Follow = (node: string, mode: FollowMode, digest?: string) => Promise<void>;
/** What a node would be at a version of what it was made from. */
export type AskVersion = (node: string, mode: FollowMode, digest?: string) => Promise<ComponentChange>;

interface Shared {
  node: WorkflowNode;
  document: WorkflowDocument;
  operations: Operation[];
  describe: (node: WorkflowNode) => NodeText;
  onFollow: Follow;
  onAsk: AskVersion;
}

export function NodeComponentField({ state, ...shared }: Shared & { state: ComponentState | undefined }) {
  const { t, i18n } = useTranslation();
  const { node, onFollow } = shared;
  const { component } = node;
  /** What the dialog is for: to choose a version, or to follow the latest one from now on. */
  const [asking, setAsking] = useState<"version" | "live" | null>(null);
  if (!component) {
    return (
      <div className={panel.explained} role="group" aria-label={t("pipeline.component")}>
        <span className={forms.label}>{t("pipeline.component")}</span>
        <p className={forms.hint}>{t("pipeline.componentHelp_embedded")}</p>
      </div>
    );
  }
  const { mode } = component;
  const name = component.name ?? state?.name ?? component.id;
  const status = state?.status ?? "current";
  const gone = status === "missing" || status === "unreadable";
  const choose = (wanted: FollowMode) => {
    if (wanted === mode) return;
    if (wanted === "live" && status === "changed") setAsking("live"); // it would run something else
    else if (mode === "live" && gone) setAsking("version"); // there is no latest one to stay with
    else void onFollow(node.id, wanted);
  };
  const about = t(`pipeline.componentStatus_${status}_${mode}`, { name, date: formatMoment(state?.saved_at, i18n.language) });
  // a step that keeps its own version works without the original
  const warns = status === "changed" || (mode === "live" && gone);
  return (
    <div className={panel.explained} role="group" aria-label={t("pipeline.component")}>
      <label className={forms.field}>
        <span className={forms.label}>{t("pipeline.component")}</span>
        <select className={forms.input} value={mode} onChange={(event) => choose(event.target.value as FollowMode)}>
          {MODES.map((item) => (
            <option key={item} value={item} disabled={item === "live" && mode !== "live" && gone}>
              {t(`pipeline.component_${item}`)}
            </option>
          ))}
        </select>
      </label>
      <p className={forms.hint}>{t(`pipeline.componentHelp_${mode}`, { name })}</p>
      <p className={warns ? panel.warning : forms.hint}>{about}</p>
      <div className={panel.snapshotActions}>
        <button type="button" className={buttons.button} onClick={() => setAsking("version")}>
          <GitCompareArrows size={14} aria-hidden="true" />
          {t("pipeline.versions")}
        </button>
      </div>
      {asking && (
        <VersionsDialog
          key={asking}
          {...shared}
          component={component}
          name={name}
          status={status}
          latest={state?.digest ?? null}
          following={asking === "live"}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}

interface Choice {
  digest: string;
  saved_at: string | null;
  current: boolean;
}

function VersionsDialog({
  node, document, operations, describe, onFollow, onAsk, component, name, status, latest, following, onClose,
}: Shared & {
  component: NodeComponent;
  name: string;
  status: ComponentState["status"];
  latest: string | null;
  /** Only the latest version is shown: the step will follow it. */
  following: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const query = useComponentVersions(component.id);
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const own = component.mode === "pinned" ? component.digest : undefined;
  const known: Choice[] = query.data?.versions ?? [];
  const versions = own === undefined || known.some((item) => item.digest === own) ? known
    : [...known, { digest: own, saved_at: null, current: false }];
  const chosen = following ? latest : asked ?? latest ?? own ?? versions[0]?.digest ?? null;
  // a live step that stays at the latest version: this one is reviewed now
  const live = following || (component.mode === "live" && chosen === latest);
  const change = useQuery({
    queryKey: ["component-change", node.id, component, live, chosen, latest],
    queryFn: () => onAsk(node.id, live ? "live" : "pinned", chosen ?? undefined),
    enabled: chosen !== null && !query.isPending,
    gcTime: 0,
    retry: false,
  });
  const action = following ? "followLatest" : component.mode === "pinned" ? "useVersion" : live ? "markReviewed" : "pinVersion";
  const nothing = component.mode === "pinned" ? !following && chosen === own : live && status === "current";
  const apply = async () => {
    setBusy(true);
    await onFollow(node.id, live ? "live" : "pinned", live ? undefined : chosen!);
    onClose();
  };
  const failure = query.error ?? change.error;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipeline.versionsTitle", { name })}
      help={<HelpLink topic="dialog.versions" about={t("pipeline.versionsTitle", { name })} apart />}
      description={t(following ? "pipeline.followIntro" : "pipeline.versionsIntro")}
      width={760}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={buttons.primary} disabled={busy || nothing || !change.data} onClick={() => void apply()}>
            {t(`pipeline.${action}`)}
          </button>
        </>
      }
    >
      {query.isPending && <p role="status">{t("common.loading")}</p>}
      {!following && query.isSuccess && (versions.length ? (
        <fieldset className={styles.versions}>
          <legend className={forms.label}>{t("pipeline.versionsList")}</legend>
          {versions.map((item) => {
            const marks = [item.current && t("pipeline.versionLatest"), item.digest === component.digest
              && t(component.mode === "pinned" ? "pipeline.versionOfStep" : "pipeline.versionReviewed")].filter(Boolean);
            return (
              <label key={item.digest} className={styles.version}>
                <input
                  type="radio"
                  name={`version ${node.id}`}
                  checked={item.digest === chosen}
                  onChange={() => setAsked(item.digest)}
                />
                <span>
                  {item.saved_at ? formatMoment(item.saved_at, i18n.language) : t("pipeline.versionOnlyHere")}
                  {marks.length > 0 && <strong> · {marks.join(" · ")}</strong>}
                </span>
                <code>{item.digest.slice(0, 8)}</code>
              </label>
            );
          })}
        </fieldset>
      ) : <p>{t("pipeline.noVersions")}</p>)}
      {failure ? <p role="alert" className={forms.error}>{errorText(t, failure)}</p> : null}
      {change.data && (
        <section aria-label={t("pipeline.changes")} aria-live="polite">
          <h3 className={styles.heading}>{t("pipeline.changes")}</h3>
          <Changes change={change.data} operations={operations} />
          {change.data.dropped.length > 0 && (
            <p className={panel.warning}>{t("pipeline.droppedValues", { names: change.data.dropped.join(", ") })}</p>
          )}
          {change.data.issues.length > 0 && (
            <>
              <p className={panel.warning}>{t("pipeline.versionProblems")}</p>
              <ul className={panel.issues}>
                {change.data.issues.map((issue) => (
                  <li key={issue.code + issue.message}>{issueText(t, issue, document, describe)}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </Dialog>
  );
}

/** What changes from a version to another one, in words. */
function Changes({ change: { changes }, operations }: { change: ComponentChange; operations: Operation[] }) {
  const { t } = useTranslation();
  if (!changes) return <p>{t("pipeline.changesUnknown")}</p>;
  if (changes.same) return <p>{t("pipeline.changesNone")}</p>;
  const said = ([
    ["datasetsAdded", changes.datasets.added], ["datasetsRemoved", changes.datasets.removed],
    ["datasetsChanged", changes.datasets.changed], ["inputsAdded", changes.inputs.added],
    ["inputsRemoved", changes.inputs.removed], ["fieldsAdded", changes.fields.added],
    ["fieldsRemoved", changes.fields.removed], ["fieldsChanged", changes.fields.changed],
  ] as const).filter(([, names]) => names.length);
  if (!said.length && !changes.steps.length && !changes.code) return <p>{t("pipeline.changesTexts")}</p>;
  return (
    <>
      {said.length > 0 && (
        <ul className={styles.said}>
          {said.map(([key, names]) => <li key={key}>{t(`pipeline.${key}`, { names: names.join(", ") })}</li>)}
        </ul>
      )}
      {changes.steps.length > 0 && (
        <ul className={styles.changed}>
          {changes.steps.map((item, index) => <ChangedStep key={index} step={item} operations={operations} />)}
        </ul>
      )}
      {changes.code && <CodeChange lines={changes.code} />}
    </>
  );
}

function ChangedStep({ step: { change, before, after, before_at, after_at }, operations }: { step: StepChange; operations: Operation[] }) {
  const { t } = useTranslation();
  const shown = after ?? before!;
  const values = (label: string, step: StepChange["after"]): ReactNode => step && (
    <div>
      <span className={forms.hint}>{label}</span>
      <StepValues step={step} />
      {step.comment && <p className={forms.hint}>{step.comment}</p>}
    </div>
  );
  return (
    <li data-change={change}>
      <strong>
        {t(`pipeline.step_${change}`, { number: (after_at ?? before_at ?? 0) + 1, title: stepTitle(shown, operations) })}
      </strong>
      {change === "changed" ? (
        <div className={styles.sides}>
          {values(t("pipeline.before"), before)}
          {values(t("pipeline.after"), after)}
        </div>
      ) : <StepValues step={shown} />}
    </li>
  );
}

const LINES = { "+": "added", "-": "removed" } as const;

/** Both versions of a function, with a sign before the lines that change. */
function CodeChange({ lines }: { lines: string[] }) {
  const { t } = useTranslation();
  return (
    <div className={styles.code} role="region" aria-label={t("pipeline.changedCode")} tabIndex={0}>
      <pre>
        {lines.map((line, index) => (
          <span key={index} data-line={LINES[line[0] as keyof typeof LINES]}>{line}{"\n"}</span>
        ))}
      </pre>
    </div>
  );
}
