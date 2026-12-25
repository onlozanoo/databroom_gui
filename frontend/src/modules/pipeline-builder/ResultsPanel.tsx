/**
 * The results, under the canvas: the rows, the columns and the figures of the selected node, and what each node of the
 * run did. It says always what the rows are: of a sample or of all the data, and whether they are old.
 */
import { ChevronDown, ChevronUp, FileDown, LoaderCircle, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import {
  givenIn, useRunProfile, useRunRows, type NodeRun, type RoundRun, type RunMode, type TableAsked, type WorkflowRun,
} from "../../api/workflowRuns";
import type { Scalar } from "../../api/parameters";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { CheckResults } from "./CheckResults";
import { CodeResults, type CodeAsked } from "./CodeResults";
import { ASSERT } from "./decisions";
import { errorText, issueText as failureText } from "../../i18n/errors";
import { usedText, valueText } from "../../parameters/values";
import { useScale } from "../../theme/scale";
import buttons from "../../ui/buttons.module.css";
import { formatMoment, formatSize } from "../../ui/format";
import forms from "../../ui/forms.module.css";
import { ProfileTables, SchemaTable } from "../../ui/ProfileTables";
import {
  DEFAULT_RESULTS_HEIGHT, isWarned, MAX_RESULTS_HEIGHT, MIN_RESULTS_HEIGHT, SAMPLE_SIZES, shownRun, stateOf, useResults,
  type Execution,
} from "./execution";
import { RoundPicker } from "./LoopPath";
import {
  firstGiven, GatheredValues, OutputPicker, RoundRows, RoundsTable, saidInRounds, ShownResult,
} from "./LoopResults";
import { COLLECTION, FOR_EACH, givenBy, knownRounds, SHOW, SUMMARY, type Rounds } from "./loops";
import loops from "./Loops.module.css";
import { NodeStatus } from "./NodeStatus";
import type { NodeText } from "./nodeText";
import { insideOf, nameOf, notMet, omittedText, outcomeNotes, roundFailure, type Named } from "./outcome";
import { publishableNodes } from "./publishable";
import { RunHistory } from "./RunHistory";
import styles from "./Results.module.css";
import { isNotKept, PAGE, RowsTable, Waiting } from "./RowsTable";

const TABS = ["preview", "schema", "profile", "code", "logs", "history"] as const;
/** The rules of a node that has them come first. */
const CHECKED_TABS = ["checks", ...TABS] as const;
/** How each round of a loop went, after what it gives. */
const LOOP_TABS = ["preview", "rounds", "schema", "profile", "code", "logs", "history"] as const;
/** What gives no table has neither columns nor figures. */
const PLAIN_TABS = ["preview", "code", "logs", "history"] as const;
type Tab = (typeof CHECKED_TABS)[number] | (typeof LOOP_TABS)[number];

function tabsOf(kind: string | undefined, inside: boolean): readonly Tab[] {
  const tabs: readonly Tab[] = kind === ASSERT ? CHECKED_TABS : kind === FOR_EACH ? LOOP_TABS
    : kind === SHOW || kind === COLLECTION ? PLAIN_TABS : TABS;
  // what a round gives inside a loop is only to look at: nothing is noted of it
  return inside ? tabs.filter((tab) => tab !== "history") : tabs;
}

interface ResultsPanelProps {
  project: string;
  workflow: string;
  /** What is on screen is the inside of a loop, in one of its rounds. */
  inside: boolean;
  /** The round of each loop that a preview runs, and how another one is chosen: undefined, the first one. */
  rounds: Rounds;
  onRound: (loop: string, value: Scalar | undefined) => void;
  /** See the inside of a loop in one of its rounds, with a node of it selected. */
  onInside: (loop: string, value: Scalar | undefined, node: string | null) => void;
  document: WorkflowDocument;
  describe: (node: WorkflowNode) => NodeText;
  execution: Execution;
  /** The only node selected. */
  selected: string | null;
  onSelect: (node: string) => void;
  onPublish: () => void;
  /** The workflow whose code is shown, and what of it is selected. */
  code: CodeAsked;
  /** The code is what was seen: it still is when the inside of a loop is opened, or left. */
  codeSeen: RefObject<boolean>;
}

export function ResultsPanel(props: ResultsPanelProps) {
  const { document, describe, execution, selected, onPublish, codeSeen } = props;
  const { t, i18n } = useTranslation();
  const { height, collapsed, sampleRows, set } = useResults();
  const [picked, setTab] = useState<Tab>(codeSeen.current ? "code" : "preview");
  const [wanted, setWanted] = useState<RunMode | null>(null);
  const id = useId();
  const number = new Intl.NumberFormat(i18n.language);
  const { runs, states, running, notice, error, start, cancel, dismiss } = execution;

  /** Of a loop: which of the things it gives, and the rows of which round. */
  const [port, setPort] = useState<string | null>(null);
  const [round, setRound] = useState<number | null>(null);

  // each node opens on its best result
  useEffect(() => {
    setWanted(null);
    setPort(null);
    setRound(null);
  }, [selected]);
  const node = selected === null ? undefined : document.definition.nodes.find((item) => item.id === selected);
  const checks = node?.kind === ASSERT;
  const tabs = tabsOf(node?.kind, props.inside);
  const tab = tabs.includes(picked) ? picked : "preview";
  useEffect(() => {
    codeSeen.current = tab === "code";
  }, [codeSeen, tab]);
  // a node with rules opens on them, and the next one goes back to its rows
  useEffect(() => setTab((now) => (checks && now === "preview" ? "checks" : !checks && now === "checks" ? "preview" : now)), [checks, selected]);
  const named: Named = { document, describe };
  const isIn = (id: string) => document.definition.nodes.some((item) => item.id === id);
  const resultIn = (mode: RunMode) => runs[mode]?.nodes.find((item) => item.node_id === selected && item.status !== "not_run");
  const both = Boolean(resultIn("full") && resultIn("preview"));
  const mode = wanted && resultIn(wanted) ? wanted : selected === null ? null : shownRun(runs, selected);
  const run = mode ? runs[mode] : undefined;
  const result = mode ? resultIn(mode) : undefined;
  const logged = run ?? newest(runs.full, runs.preview);
  const publishable = runs.full && publishableNodes(runs.full, selected).length > 0;

  const onTabKey = (event: KeyboardEvent) => {
    const at = tabs.indexOf(tab);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const chosen = tabs[(next + tabs.length) % tabs.length];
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
    if (tab === "code") return <CodeResults {...props.code} />;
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
    if (tab === "checks" && result.checks) {
      return (
        <CheckResults key={`${run.mode} ${node.id}`} project={props.project} workflow={props.workflow} run={run} result={result} node={node} />
      );
    }
    if (tab === "rounds") {
      return result.rounds
        ? <RoundsTable key={run.run_id} result={result} named={named} onInside={(item) => lookInside(node.id, item)} />
        : <p className={styles.empty}>{t(result.snapshot ? "loops.roundsOfSnapshot" : "loops.noRounds")}</p>;
    }
    if (result.status === "skipped") {
      return (
        <div className={styles.empty}>
          <p>{omittedText(t, result, named)}</p>
          <button
            type="button"
            className={buttons.button}
            onClick={() => void start({ mode: "preview", scope: "until", targets: [node.id] })}
          >
            {t("flow.previewAnyway")}
          </button>
        </div>
      );
    }
    if (result.status !== "success") {
      const failed = result.rounds?.ran.find((item) => item.status === "failed");
      return <Problem result={result} named={named} onInside={failed && (() => lookInside(node.id, failed))} />;
    }
    const notes = outcomeNotes(t, result, named);
    const said = notes.length > 0 && <div className={styles.basis} role="status">{notes.map((note) => <p key={note}>{note}</p>)}</div>;
    if (result.shown) return <>{said}<ShownResult shown={result.shown} name={describe(node).title} /></>;
    if (node.kind === COLLECTION) return <p className={styles.empty}>{t("loops.gaveValue", { value: valueText(t, result.value) })}</p>;
    // with the results it still has: they could not be saved any more if the new run left them out
    const others = run.mode === "full" ? run.nodes.filter((item) => item.kept === "result" && isIn(item.node_id)).map((item) => item.node_id) : [];
    const again = running[run.mode] ? <Waiting text={t("pipeline.state_running")} /> : (
      <NotKept
        rows={result.rows}
        onAgain={() => void start({ mode: run.mode, scope: others.length ? "selection" : "until", targets: [...others, node.id], parameters: givenIn(run) })}
      />
    );
    const given = result.rounds ? result.outputs : null;
    const at = !given ? null : port !== null && port in given ? port : firstGiven(given);
    const output = at === null ? undefined : given![at];
    // the rows of a round are apart only where those of all of them go one after the other
    const apart = mode === "full" && at !== null && at !== SUMMARY && output!.type === "dataset" && result.rounds!.total > 1
      && givenBy(node, at)?.config.shape !== "columns";
    const only = apart && result.rounds!.ran.some((item) => item.number === round && item.status === "success") ? round : null;
    const name = output && at !== SUMMARY ? output.name : describe(node).title;
    const bar = given && (
      <div className={loops.bar}>
        <OutputPicker outputs={given} chosen={at!} onChange={setPort} />
        {apart && <RoundRows rounds={result.rounds!} chosen={only} onChange={setRound} />}
        {mode === "preview" && result.rounds && <PreviewRound {...props} node={node} />}
      </div>
    );
    const table: TableAsked = { node: node.id, ...(at === null ? {} : { port: at }), ...(only === null ? {} : { round: only }) };
    const shown = { project: props.project, workflow: props.workflow, run: run.run_id, table, again };
    const which = `${run.mode} ${node.id} ${at} ${only}`;
    return (
      <>
        {said}
        {bar}
        {at !== null && result.rounds!.left_out.includes(at) ? <p className={styles.empty}>{t("loops.nothingThere")}</p>
          : output?.value ? (tab === "preview" ? <GatheredValues key={which} gathered={output.value} name={name} />
            : <p className={styles.empty}>{t("loops.valuesHaveNoColumns")}</p>)
          : result.kept === null ? again
          : tab === "schema" || tab === "profile" ? <Figures key={which} {...shown} view={tab} />
          : <Rows key={which} {...shown} name={name} />}
      </>
    );
  };

  const lookInside = (loop: string, item: RoundRun) =>
    props.onInside(loop, item.number === 1 ? undefined : item.value, item.status === "failed" ? item.node : null);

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
            {tabs.map((item) => (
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
        {!props.inside && <button
          type="button"
          className={buttons.button}
          disabled={!publishable}
          title={publishable ? undefined
            : t(Object.keys(runs.full?.skipped_outputs ?? {}).length && !runs.full!.stale ? "flow.nothingToPublish" : "pipeline.publishNeeds")}
          onClick={onPublish}
        >
          <FileDown size={14} aria-hidden="true" />
          {t("pipeline.publish")}
        </button>}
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
      {result.status === "success" && result.omitted_by && (
        <span className={styles.badge} data-kind="sample">{t("flow.notChosen")}</span>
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

/** The round of a loop that its preview runs: another one runs as soon as it is chosen. */
function PreviewRound({ execution, rounds, onRound, node }: Pick<ResultsPanelProps, "execution" | "rounds" | "onRound"> & { node: WorkflowNode }) {
  const { t } = useTranslation();
  const known = knownRounds(node, [execution.runs.full, execution.runs.preview]);
  return (
    <RoundPicker
      known={known}
      chosen={rounds[node.id]}
      label={t("loops.roundPreviewed")}
      onChange={(value) => {
        onRound(node.id, value);
        const chosen = value === undefined ? known?.values[0] : value;
        void execution.start({
          mode: "preview", scope: "until", targets: [node.id], ...(chosen === undefined ? {} : { rounds: { [node.id]: chosen } }),
        });
      }}
    />
  );
}

/** Why a node has no rows. ``onInside``: see the round that failed. */
function Problem({ result, named, onInside }: { result: NodeRun; named: Named; onInside?: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className={styles.problem}>
      <strong>{t(`pipeline.state_${result.status}`)}</strong>
      <p>{reason(t, result, named) ?? t(`pipeline.why_${result.status}`)}</p>
      {onInside && <button type="button" className={buttons.button} onClick={onInside}>{t("loops.lookInside")}</button>}
    </div>
  );
}

function reason(t: ReturnType<typeof useTranslation>["t"], result: NodeRun, named: Named): string | null {
  if (result.status !== "failed" || !result.message) return null;
  if (result.code === "workflow_checks_failed" && result.checks) {
    return t("rules.stopped", { names: notMet(t, result, named, "critical") });
  }
  const round = result.rounds?.ran.find((item) => item.status === "failed");
  if (round) {
    return t("loops.failedAt", {
      number: round.number, total: result.rounds!.total, value: valueText(t, round.value),
      message: roundFailure(t, round, insideOf(named, result.node_id)),
    });
  }
  return failureText(t, { index: 0, message: result.message, code: result.code ?? undefined, details: result.details ?? undefined } as
    Parameters<typeof failureText>[1]);
}

function Rows({ project, workflow, run, table, name, again }: {
  project: string; workflow: string; run: string; table: TableAsked; name: string; again: ReactNode;
}) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const query = useRunRows(project, workflow, run, table, offset, PAGE);
  return <RowsTable query={query} offset={offset} onOffset={setOffset} label={t("pipeline.rowsOf", { name })} again={again} />;
}

function Figures({ project, workflow, run, table, view, again }: {
  project: string; workflow: string; run: string; table: TableAsked; view: "schema" | "profile"; again: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const query = useRunProfile(project, workflow, run, table);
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
  const names: Named = { document, describe };
  const named = (id: string | null) => (id === null ? null : nameOf(names, id));
  const warned = run.status === "success" && run.nodes.some(isWarned);
  const notes = (node: NodeRun) => [
    ...outcomeNotes(t, node, names),
    ...(node.snapshot ? [t("pipeline.fromSnapshot", { date: formatMoment(node.snapshot.taken_at, i18n.language) })] : []),
    // those of a decision are in what it chose
    ...Object.entries(node.decision ? {} : node.values ?? {}).map(([target, value]) => `${target} = ${valueText(t, value)}`),
    ...(node.rounds?.left_out.length
      ? [t("loops.nothingIn", { names: node.rounds.left_out.map((port) => node.outputs?.[port]?.name ?? port).join(", ") })] : []),
    ...saidInRounds(t, node, names),
    ...(node.shown ? [node.shown.text ?? t("loops.showedRows", { count: node.shown.table?.total ?? 0 })] : []),
    ...(node.cached ? [t(`pipeline.fromCache_${node.cached_in ?? "known"}`)] : []),
    ...(node.kept === "disk" ? [t("pipeline.keptOnDisk")] : node.status === "success" && node.kept === null && node.rows !== null ? [t("pipeline.notKeptShort")] : []),
    ...node.conversions.map((item) => t(item.node ? "pipeline.converted" : "pipeline.convertedSource", {
      name: named(item.node), from: t(`engine.${item.from}`), to: t(`engine.${item.to}`), count: item.rows,
      total: number.format(item.rows),
    })),
    ...(node.failures.length > 0 && (node.status === "success" || node.failures.length > 1)
      ? [t("pipeline.failedTimes", { count: node.failures.length, message: node.failures.at(-1)!.message })] : []),
    ...(node.fallback ? [t("pipeline.usedInstead", { name: named(node.fallback.node) })] : []),
    ...(node.status === "success" || node.status === "skipped" ? []
      : [reason(t, node, names) ?? t(`pipeline.why_${node.status}`)]),
  ];
  return (
    <>
      <p className={styles.basis}>
        {t("pipeline.runSummary", {
          kind: t(`pipeline.shown_${run.mode}`), status: t(`pipeline.state_${warned ? "warned" : run.status}`),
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
