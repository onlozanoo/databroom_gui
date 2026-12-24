/**
 * The results, under the canvas: the rows, the columns and the figures of the selected node, and what each node of the
 * run did. It says always what the rows are: of a sample or of all the data, and whether they are old.
 */
import { ChevronDown, ChevronUp, FileDown, LoaderCircle, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { givenIn, useRunProfile, useRunRows, type NodeRun, type RunMode, type WorkflowRun } from "../../api/workflowRuns";
import { ApiError } from "../../api/client";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText, issueText as failureText } from "../../i18n/errors";
import { usedText, valueText } from "../../parameters/values";
import { useScale } from "../../theme/scale";
import buttons from "../../ui/buttons.module.css";
import { formatMoment, formatSize } from "../../ui/format";
import forms from "../../ui/forms.module.css";
import { ProfileTables, SchemaTable } from "../../ui/ProfileTables";
import {
  bestRun, DEFAULT_RESULTS_HEIGHT, MAX_RESULTS_HEIGHT, MIN_RESULTS_HEIGHT, SAMPLE_SIZES, stateOf, useResults, type Execution,
} from "./execution";
import { NodeStatus } from "./NodeStatus";
import type { NodeText } from "./nodeText";
import { publishableNodes } from "./publishable";
import { RunHistory } from "./RunHistory";
import styles from "./Results.module.css";

const TABS = ["preview", "schema", "profile", "logs", "history"] as const;
type Tab = (typeof TABS)[number];
const PAGE = 100;

interface ResultsPanelProps {
  project: string;
  workflow: string;
  document: WorkflowDocument;
  describe: (node: WorkflowNode) => NodeText;
  execution: Execution;
  /** The only node selected. */
  selected: string | null;
  onSelect: (node: string) => void;
  onPublish: () => void;
}

export function ResultsPanel(props: ResultsPanelProps) {
  const { document, describe, execution, selected, onPublish } = props;
  const { t, i18n } = useTranslation();
  const { height, collapsed, sampleRows, set } = useResults();
  const [tab, setTab] = useState<Tab>("preview");
  const [wanted, setWanted] = useState<RunMode | null>(null);
  const id = useId();
  const number = new Intl.NumberFormat(i18n.language);
  const { runs, states, running, notice, error, start, cancel, dismiss } = execution;

  // each node opens on its best result
  useEffect(() => setWanted(null), [selected]);
  const node = selected === null ? undefined : document.definition.nodes.find((item) => item.id === selected);
  const isIn = (id: string) => document.definition.nodes.some((item) => item.id === id);
  const resultIn = (mode: RunMode) => runs[mode]?.nodes.find((item) => item.node_id === selected && item.status !== "not_run");
  const both = Boolean(resultIn("full") && resultIn("preview"));
  const mode = wanted && resultIn(wanted) ? wanted : selected === null ? null : bestRun(runs, selected);
  const run = mode ? runs[mode] : undefined;
  const result = mode ? resultIn(mode) : undefined;
  const logged = run ?? newest(runs.full, runs.preview);
  const publishable = runs.full && publishableNodes(runs.full, selected).length > 0;

  const onTabKey = (event: KeyboardEvent) => {
    const at = TABS.indexOf(tab);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const chosen = TABS[(next + TABS.length) % TABS.length];
    setTab(chosen);
    window.document.getElementById(`${id}-${chosen}`)?.focus();
  };

  const body = (): ReactNode => {
    if (tab === "logs") {
      return logged ? <Logs run={logged} document={document} describe={describe} onSelect={props.onSelect} />
        : <p className={styles.empty}>{t("pipeline.noRuns")}</p>;
    }
    if (tab === "history") {
      return <RunHistory project={props.project} workflow={props.workflow} document={document} describe={describe} />;
    }
    if (!node) return <p className={styles.empty}>{t("pipeline.selectForResults")}</p>;
    if (!result || !run) {
      if (running.preview || running.full) return <Waiting text={t("pipeline.state_running")} />;
      if (states[node.id]?.state === "unconfigured") return <p className={styles.empty}>{t("pipeline.unconfiguredResults")}</p>;
      return (
        <div className={styles.empty}>
          <p>{t("pipeline.noResults")}</p>
          <button
            type="button"
            className={buttons.button}
            onClick={() => void start({ mode: "preview", scope: "until", targets: [node.id] })}
          >
            {t("pipeline.previewIt")}
          </button>
        </div>
      );
    }
    if (result.status !== "success") return <Problem result={result} />;
    // with the results it still has: they could not be saved any more if the new run left them out
    const others = run.mode === "full" ? run.nodes.filter((item) => item.kept === "result" && isIn(item.node_id)).map((item) => item.node_id) : [];
    const again = running[run.mode] ? <Waiting text={t("pipeline.state_running")} /> : (
      <NotKept
        rows={result.rows}
        onAgain={() => void start({ mode: run.mode, scope: others.length ? "selection" : "until", targets: [...others, node.id], parameters: givenIn(run) })}
      />
    );
    if (result.kept === null) return again;
    const shown = { project: props.project, workflow: props.workflow, run: run.run_id, node: node.id, again };
    if (tab === "preview") return <Rows key={`${run.mode} ${node.id}`} {...shown} name={describe(node).title} />;
    return <Figures key={run.mode} {...shown} view={tab} />;
  };

  const limit = notice?.kind === "limit" ? notice.details : null;
  return (
    <section
      className={styles.panel}
      aria-label={t("pipeline.resultsPanel")}
      style={collapsed ? undefined : { height: `${height / 16}rem` }}
    >
      {!collapsed && <Resizer />}
      <div className={styles.header}>
        <button
          type="button"
          className={buttons.icon}
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? "pipeline.showResults" : "pipeline.hideResults")}
          title={t(collapsed ? "pipeline.showResults" : "pipeline.hideResults")}
          onClick={() => set({ collapsed: !collapsed })}
        >
          {collapsed ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </button>
        <h2 className={styles.title}>{node ? describe(node).title : t("pipeline.resultsPanel")}</h2>
        {!collapsed && (
          <div role="tablist" aria-label={t("pipeline.resultViews")} className={styles.tabs} onKeyDown={onTabKey}>
            {TABS.map((item) => (
              <button
                key={item}
                id={`${id}-${item}`}
                type="button"
                role="tab"
                aria-selected={tab === item}
                aria-controls={`${id}-panel`}
                tabIndex={tab === item ? 0 : -1}
                className={styles.tab}
                onClick={() => setTab(item)}
              >
                {t(`pipeline.tab_${item}`)}
              </button>
            ))}
          </div>
        )}
        {result && run && <Badges result={result} run={run} />}
        <span className={styles.space} />
        {running.preview && (
          <button type="button" className={buttons.button} onClick={() => cancel("preview")}>
            <LoaderCircle size={14} aria-hidden="true" />
            {t("pipeline.cancelPreview")}
          </button>
        )}
        {!collapsed && both && (
          <select
            className={forms.input}
            aria-label={t("pipeline.resultShown")}
            value={mode ?? "full"}
            onChange={(event) => setWanted(event.target.value as RunMode)}
          >
            <option value="full">{t("pipeline.badge_complete")}</option>
            <option value="preview">{t("pipeline.shown_preview")}</option>
          </select>
        )}
        {!collapsed && (
          <select
            className={forms.input}
            aria-label={t("pipeline.sampleSize")}
            title={t("pipeline.sampleSizeHint")}
            value={sampleRows}
            onChange={(event) => set({ sampleRows: Number(event.target.value) })}
          >
            {SAMPLE_SIZES.map((rows) => (
              <option key={rows} value={rows}>{t("pipeline.sampleOf", { total: number.format(rows) })}</option>
            ))}
          </select>
        )}
        <button
          type="button"
          className={buttons.button}
          disabled={!publishable}
          title={publishable ? undefined : t("pipeline.publishNeeds")}
          onClick={onPublish}
        >
          <FileDown size={14} aria-hidden="true" />
          {t("pipeline.publish")}
        </button>
      </div>
      {(error || notice) && (
        <div role="alert" className={styles.notice}>
          <span>
            {error ? errorText(t, error) : t(`pipeline.${notice!.kind === "limit" ? "limited" : "slow"}_${notice!.mode}`, {
              size: formatSize(Number(limit?.bytes ?? 0), i18n.language), limit: formatSize(Number(limit?.limit ?? 0), i18n.language),
            })}
          </span>
          <button type="button" className={buttons.icon} aria-label={t("common.close")} onClick={dismiss}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {!collapsed && (
        <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} className={styles.content}>{body()}</div>
      )}
    </section>
  );
}

const newest = (one?: WorkflowRun, other?: WorkflowRun) =>
  (!one || (other && other.started_at > one.started_at) ? other : one);

function Badges({ result, run }: { result: NodeRun; run: WorkflowRun }) {
  const { t, i18n } = useTranslation();
  const given = (run.parameters ?? []).filter((item) => item.level === "run");
  const kind = run.mode === "full" ? "complete" : !result.sample ? "allRows" : result.approximate ? "approximate" : "sample";
  return (
    <span className={styles.badges}>
      <NodeStatus info={{ state: stateOf(result), run: result }} />
      {result.status === "success" && (
        <span className={styles.badge} data-kind={kind} title={t(`pipeline.badgeHelp_${kind}`)}>
          {t(`pipeline.badge_${kind}`, { total: new Intl.NumberFormat(i18n.language).format(run.sample_rows) })}
        </span>
      )}
      {given.length > 0 && (
        <span className={styles.badge} title={usedText(t, given)}>{t("parameters.otherValues")}</span>
      )}
      {result.engine && <span className={styles.badge}>{t(`engine.${result.engine}`)}</span>}
      {result.snapshot && (
        <span className={styles.badge} title={t("pipeline.fromSnapshot", { date: formatMoment(result.snapshot.taken_at, i18n.language) })}>
          {t("pipeline.snapshot_kept")}
        </span>
      )}
    </span>
  );
}

const Waiting = ({ text }: { text: string }) => <p role="status" className={styles.empty}>{text}…</p>;

/** The node went well, but its rows left to make room for others. */
function NotKept({ rows, onAgain }: { rows: number | null; onAgain: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <div className={styles.empty}>
      <p>{t("pipeline.notKept", { count: rows ?? 0, total: new Intl.NumberFormat(i18n.language).format(rows ?? 0) })}</p>
      <button type="button" className={buttons.button} onClick={onAgain}>{t("pipeline.computeAgain")}</button>
    </div>
  );
}

/** They were there when the run ended, and are not any more. */
const isNotKept = (error: unknown) => error instanceof ApiError && error.code === "workflow_not_kept";

/** Why a node has no rows. */
function Problem({ result }: { result: NodeRun }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className={styles.problem}>
      <strong>{t(`pipeline.state_${result.status}`)}</strong>
      <p>{reason(t, result) ?? t(`pipeline.why_${result.status}`)}</p>
    </div>
  );
}

function reason(t: ReturnType<typeof useTranslation>["t"], result: NodeRun): string | null {
  if (result.status !== "failed" || !result.message) return null;
  return failureText(t, { index: 0, message: result.message, code: result.code ?? undefined, details: result.details ?? undefined } as
    Parameters<typeof failureText>[1]);
}

function Rows({ project, workflow, run, node, name, again }: {
  project: string; workflow: string; run: string; node: string; name: string; again: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [offset, setOffset] = useState(0);
  const query = useRunRows(project, workflow, run, node, offset, PAGE);
  const number = new Intl.NumberFormat(i18n.language);
  const total = query.data?.total ?? 0;
  // a new run can give fewer rows
  useEffect(() => {
    if (query.data && offset > 0 && offset >= total) setOffset(0);
  }, [query.data, offset, total]);
  if (isNotKept(query.error)) return again;
  if (query.isError) return <p role="alert" className={styles.problem}>{errorText(t, query.error)}</p>;
  if (!query.data) return <Waiting text={t("common.loading").replace(/…$/, "")} />;
  const { columns, rows } = query.data;
  const from = query.data.offset;
  return (
    <>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("pipeline.rowsOf", { name })}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col"><span className="visually-hidden">{t("pipeline.rowNumber")}</span></th>
              {columns.map((column, index) => (
                <th key={index} scope="col">{column.name} <span className={styles.dtype}>{column.dtype}</span></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                <th scope="row">{number.format(from + index + 1)}</th>
                {row.map((value, column) => (
                  <td key={column}>{value === null ? <span className={styles.null}>null</span> : String(value)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > PAGE && (
        <div className={styles.pages}>
          <button type="button" className={buttons.button} disabled={offset === 0} onClick={() => setOffset(offset - PAGE)}>
            {t("pipeline.previousRows")}
          </button>
          <span role="status">
            {t("pipeline.rowsShown", {
              from: number.format(from + 1), to: number.format(from + rows.length), total: number.format(total),
            })}
          </span>
          <button
            type="button"
            className={buttons.button}
            disabled={offset + PAGE >= total}
            onClick={() => setOffset(offset + PAGE)}
          >
            {t("pipeline.nextRows")}
          </button>
        </div>
      )}
    </>
  );
}

function Figures({ project, workflow, run, node, view, again }: {
  project: string; workflow: string; run: string; node: string; view: "schema" | "profile"; again: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const query = useRunProfile(project, workflow, run, node);
  if (isNotKept(query.error)) return again;
  if (query.isError) return <p role="alert" className={styles.problem}>{errorText(t, query.error)}</p>;
  if (!query.data) return <Waiting text={t("common.loading").replace(/…$/, "")} />;
  const { data } = query;
  const total = new Intl.NumberFormat(i18n.language).format(data.rows);
  return (
    <>
      <p className={styles.basis}>{t(data.sample ? "pipeline.figuresSample" : "pipeline.figuresAll", { count: data.rows, total })}</p>
      {view === "schema" ? <SchemaTable profile={data} /> : <ProfileTables profile={data} />}
    </>
  );
}

/** What each node of a run did. */
function Logs({ run, document, describe, onSelect }: {
  run: WorkflowRun; document: WorkflowDocument; describe: (node: WorkflowNode) => NodeText; onSelect: (node: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const hundredths = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const time = (seconds: number) => (seconds > 0 && seconds < 0.01 ? `< ${hundredths.format(0.01)}` : hundredths.format(seconds));
  const number = new Intl.NumberFormat(i18n.language);
  const named = (id: string | null) => {
    const node = document.definition.nodes.find((item) => item.id === id);
    return node ? describe(node).title : id;
  };
  const notes = (node: NodeRun) => [
    ...(node.snapshot ? [t("pipeline.fromSnapshot", { date: formatMoment(node.snapshot.taken_at, i18n.language) })] : []),
    ...Object.entries(node.values ?? {}).map(([target, value]) => `${target} = ${valueText(t, value)}`),
    ...(node.cached ? [t(`pipeline.fromCache_${node.cached_in ?? "known"}`)] : []),
    ...(node.kept === "disk" ? [t("pipeline.keptOnDisk")] : node.status === "success" && node.kept === null ? [t("pipeline.notKeptShort")] : []),
    ...node.conversions.map((item) => t(item.node ? "pipeline.converted" : "pipeline.convertedSource", {
      name: named(item.node), from: t(`engine.${item.from}`), to: t(`engine.${item.to}`), count: item.rows,
      total: number.format(item.rows),
    })),
    ...(node.failures.length > 0 && (node.status === "success" || node.failures.length > 1)
      ? [t("pipeline.failedTimes", { count: node.failures.length, message: node.failures.at(-1)!.message })] : []),
    ...(node.fallback ? [t("pipeline.usedInstead", { name: named(node.fallback.node) })] : []),
    ...(node.status === "success" ? [] : [reason(t, node) ?? t(`pipeline.why_${node.status}`)]),
  ];
  return (
    <>
      <p className={styles.basis}>
        {t("pipeline.runSummary", {
          kind: t(`pipeline.shown_${run.mode}`), status: t(`pipeline.state_${run.status}`),
          time: new Date(run.started_at).toLocaleTimeString(i18n.language), seconds: time(run.seconds),
        })}
        {run.stale && ` ${t("pipeline.runOld")}`}
        {run.parameters?.length ? ` ${t("parameters.ranWith", { values: usedText(t, run.parameters) })}` : ""}
      </p>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("pipeline.logsTable")}>
        <table className={`${styles.table} ${styles.logs}`}>
          <thead>
            <tr>
              <th scope="col">{t("pipeline.step")}</th>
              <th scope="col">{t("pipeline.stateColumn")}</th>
              <th scope="col">{t("pipeline.seconds")}</th>
              <th scope="col">{t("pipeline.engineColumn")}</th>
              <th scope="col">{t("pipeline.details")}</th>
            </tr>
          </thead>
          <tbody>
            {run.nodes.filter((node) => node.status !== "not_run").map((node) => (
              <tr key={node.node_id}>
                <th scope="row">
                  {document.definition.nodes.some((item) => item.id === node.node_id)
                    ? <button type="button" className={styles.link} onClick={() => onSelect(node.node_id)}>{named(node.node_id)}</button>
                    : named(node.node_id)}
                </th>
                <td><NodeStatus info={{ state: stateOf(node), run: node }} /></td>
                <td>{time(node.seconds)}</td>
                <td>{node.engine ? t(`engine.${node.engine}`) : ""}</td>
                <td>{notes(node).map((note, index) => <div key={index}>{note}</div>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const KEY_STEP = 24;

/** The upper edge: drag it, or use the arrows, Home (lowest) and End (highest). */
function Resizer() {
  const { t } = useTranslation();
  const scale = useScale((state) => state.scale);
  const { height, set } = useResults();
  const drag = useRef<{ y: number; from: number } | null>(null);
  const onEnd = () => {
    drag.current = null;
  };
  return (
    <div
      className={styles.resizer}
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={t("pipeline.resizeResults")}
      aria-valuenow={height}
      aria-valuemin={MIN_RESULTS_HEIGHT}
      aria-valuemax={MAX_RESULTS_HEIGHT}
      aria-valuetext={t("pipeline.panelWidth", { width: height })}
      title={t("pipeline.resizeResultsHint")}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { y: event.clientY, from: height };
      }}
      onPointerMove={(event) => {
        if (drag.current) set({ height: drag.current.from + (drag.current.y - event.clientY) / scale });
      }}
      onPointerUp={onEnd}
      onLostPointerCapture={onEnd}
      onDoubleClick={() => set({ height: DEFAULT_RESULTS_HEIGHT })}
      onKeyDown={(event) => {
        const next = {
          ArrowUp: height + KEY_STEP, ArrowDown: height - KEY_STEP, Home: MIN_RESULTS_HEIGHT, End: MAX_RESULTS_HEIGHT,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        set({ height: next });
      }}
    />
  );
}
