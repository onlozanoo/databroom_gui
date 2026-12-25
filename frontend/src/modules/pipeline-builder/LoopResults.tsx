/** What a loop gave, round by round, what it gathered, and what a step shows. */
import { SquareArrowOutDownRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Scalar } from "../../api/parameters";
import type { Gathered, LoopOutput, NodeRounds, NodeRun, RoundRun, Shown, ShownTable } from "../../api/workflowRuns";
import { valueText } from "../../parameters/values";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { OUT, SUMMARY } from "./loops";
import styles from "./Loops.module.css";
import { NodeStatus } from "./NodeStatus";
import { insideOf, nameOf, roundFailure, type Named } from "./outcome";
import results from "./Results.module.css";

/** How many rounds, or values, are listed until more are asked for. */
const PART = 200;

/** A part of a long list, and the way to see more of it. */
function usePart<T>(items: T[]) {
  const { t, i18n } = useTranslation();
  const [most, setMost] = useState(PART);
  const left = items.length - most;
  return {
    part: items.slice(0, most),
    more: left > 0 && (
      <button type="button" className={buttons.button} onClick={() => setMost((count) => count + PART)}>
        {t("loops.showMore", { count: left, total: new Intl.NumberFormat(i18n.language).format(left) })}
      </button>
    ),
  };
}

/** What a loop gives, to look at one of them: its tables and collections, and its summary. */
export const givenIn = (outputs: Record<string, LoopOutput>): string[] => Object.keys(outputs).filter((port) => port !== SUMMARY);

/** The one that is seen when none is asked for: its first table, or else what it gathered first. */
export const firstGiven = (outputs: Record<string, LoopOutput>): string => {
  const given = givenIn(outputs);
  return given.find((port) => outputs[port].type === "dataset") ?? given[0] ?? SUMMARY;
};

export function OutputPicker({ outputs, chosen, onChange }: {
  outputs: Record<string, LoopOutput>; chosen: string; onChange: (port: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <span className={styles.round}>
      <label>
        <span className={forms.label}>{t("loops.outputShown")}</span>{" "}
        <select className={forms.input} value={chosen} onChange={(event) => onChange(event.target.value)}>
          {givenIn(outputs).map((port) => <option key={port} value={port}>{outputs[port].name}</option>)}
          <option value={SUMMARY}>{t("loops.summary")}</option>
        </select>
      </label>
    </span>
  );
}

/** The rounds whose rows can be told apart in what the loop gave. */
export function RoundRows({ rounds, chosen, onChange }: {
  rounds: NodeRounds; chosen: number | null; onChange: (round: number | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <span className={styles.round}>
      <label>
        <span className={forms.label}>{t("loops.rowsOf")}</span>{" "}
        <select
          className={forms.input}
          value={chosen ?? ""}
          onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
        >
          <option value="">{t("loops.allRounds")}</option>
          {rounds.ran.filter((round) => round.status === "success").slice(0, 1000).map((round) => (
            <option key={round.number} value={round.number}>{`${round.number} · ${valueText(t, round.value)}`}</option>
          ))}
        </select>
      </label>
    </span>
  );
}

/** How each round went. */
export function RoundsTable({ result, named, onInside }: {
  result: NodeRun; named: Named;
  /** See its inside: with the node that failed, when one did. */
  onInside: (round: RoundRun) => void;
}) {
  const { t, i18n } = useTranslation();
  const rounds = result.rounds!;
  const { part, more } = usePart(rounds.ran);
  const number = new Intl.NumberFormat(i18n.language);
  const inner = insideOf(named, result.node_id);
  const tables = Object.entries(result.outputs ?? {}).filter(([port, output]) => port.startsWith(OUT) && output.type === "dataset");
  const shows = rounds.ran.some((round) => round.shown.length > 0);
  const failed = rounds.ran.filter((round) => round.status === "failed").length;
  const noted = rounds.ran.some((round) => round.message || round.left_out.length > 0);
  return (
    <>
      <p className={results.basis} role="status">
        {rounds.ran.length < rounds.total && result.sample
          ? t("loops.oneRan", { count: rounds.total, total: number.format(rounds.total) })
          : t("loops.roundsRan", { count: rounds.total, total: number.format(rounds.total) })}
        {failed > 0 && ` ${t("loops.roundsFailed", { count: failed })}`}
      </p>
      <div className={results.scroll} tabIndex={0} role="region" aria-label={t("loops.roundsTable")}>
        <table className={`${results.table} ${results.logs}`}>
          <thead>
            <tr>
              <th scope="col">{t("loops.round")}</th>
              <th scope="col">{t("loops.value")}</th>
              <th scope="col">{t("pipeline.stateColumn")}</th>
              {tables.map(([port, output]) => <th key={port} scope="col">{t("loops.rowsIn", { name: output.name })}</th>)}
              {shows && <th scope="col">{t("loops.shown")}</th>}
              {noted && <th scope="col">{t("pipeline.details")}</th>}
              <th scope="col"><span className="visually-hidden">{t("loops.lookInside")}</span></th>
            </tr>
          </thead>
          <tbody>
            {part.map((round) => (
              <tr key={round.number}>
                <th scope="row">{number.format(round.number)}</th>
                <td>{valueText(t, round.value)}</td>
                <td>
                  {round.status === "not_run" ? t("loops.notRun") : <NodeStatus info={{ state: round.status }} />}
                </td>
                {tables.map(([port]) => <td key={port}>{round.rows[port] === undefined ? "–" : number.format(round.rows[port])}</td>)}
                {shows && <td>{round.shown.map((item, index) => <ShownIn key={index} shown={item} />)}</td>}
                {noted && (
                  <td>
                    {round.message && <div>{roundFailure(t, round, inner)}</div>}
                    {round.left_out.length > 0 && (
                      <div>{t("loops.leftOut", { names: round.left_out.map((port) => result.outputs?.[port]?.name ?? port).join(", ") })}</div>
                    )}
                  </td>
                )}
                <td>
                  {round.status !== "not_run" && (
                    <button
                      type="button"
                      className={buttons.icon}
                      aria-label={t("loops.lookInsideOf", { number: round.number, value: valueText(t, round.value) })}
                      title={t("loops.lookInside")}
                      onClick={() => onInside(round)}
                    >
                      <SquareArrowOutDownRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more && <div className={results.pages}>{more}</div>}
    </>
  );
}

/** What a step showed in a round, in its row: the text, and how many rows its table had. */
function ShownIn({ shown }: { shown: Shown }) {
  const { t, i18n } = useTranslation();
  return (
    <div className={styles.shownIn}>
      {shown.text}
      {shown.table && (
        <details>
          <summary>{t("loops.firstRows", {
            count: shown.table.total, shown: shown.table.rows.length, total: new Intl.NumberFormat(i18n.language).format(shown.table.total),
          })}</summary>
          <SmallTable table={shown.table} />
        </details>
      )}
    </div>
  );
}

function SmallTable({ table }: { table: ShownTable }) {
  return (
    <div className={styles.small}>
      <table className={results.table}>
        <thead>
          <tr>{table.columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>
              {row.map((value, column) => (
                <td key={column}>{value === null ? <span className={results.null}>null</span> : String(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What a step shows. */
export function ShownResult({ shown, name }: { shown: Shown; name: string }) {
  const { t, i18n } = useTranslation();
  return (
    <div className={results.scroll} tabIndex={0} role="region" aria-label={t("loops.shownBy", { name })}>
      <div className={styles.said}>
        {shown.text !== null && <p className={styles.shown}>{shown.text}</p>}
        {shown.table && (
          <>
            <p className={results.basis}>{t("loops.firstRows", {
              count: shown.table.total, shown: shown.table.rows.length, total: new Intl.NumberFormat(i18n.language).format(shown.table.total),
            })}</p>
            <SmallTable table={shown.table} />
          </>
        )}
      </div>
    </div>
  );
}

/** What a loop gathered: a list of values, or the value of each round with the one it gave. */
export function GatheredValues({ gathered, name }: { gathered: Gathered; name: string }) {
  const { t, i18n } = useTranslation();
  const { part, more } = usePart(gathered.items);
  const { as } = gathered;
  const total = new Intl.NumberFormat(i18n.language).format(gathered.items.length);
  return (
    <>
      <p className={results.basis} role="status">{t(`loops.gathered_${as}`)} · {t("loops.valuesIn", { count: gathered.items.length, total })}</p>
      <div className={results.scroll} tabIndex={0} role="region" aria-label={t("loops.valuesOf", { name })}>
        <div className={styles.said}>
          {as === "dict" ? (
            <dl className={styles.pairs}>
              {(part as [Scalar, Scalar][]).map(([key, value], index) => (
                <div key={index}>
                  <dt>{valueText(t, key)}</dt>
                  <dd>{valueText(t, value)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <ol className={styles.values} data-as={as}>
              {(part as Scalar[]).map((value, index) => <li key={index}>{valueText(t, value)}</li>)}
            </ol>
          )}
        </div>
      </div>
      {more && <div className={results.pages}>{more}</div>}
    </>
  );
}

/** What the steps inside a loop showed, for the log: a line for each. */
export function saidInRounds(t: ReturnType<typeof useTranslation>["t"], result: NodeRun, named: Named, most = 100): string[] {
  const said = (result.rounds?.ran ?? []).flatMap((round) => round.shown.map((shown) => ({ round, shown })));
  if (!said.length) return [];
  const inner = insideOf(named, result.node_id);
  const several = new Set(said.map(({ shown }) => shown.node)).size > 1;
  const lines = said.slice(0, most).map(({ round, shown }) => {
    const text = shown.text ?? t("loops.showedRows", { count: shown.table?.total ?? 0 });
    return t("loops.saidIn", {
      number: round.number, value: valueText(t, round.value), text: several ? `${nameOf(inner, shown.node)}: ${text}` : text,
    });
  });
  return said.length > most ? [...lines, t("loops.saidMore", { count: said.length - most })] : lines;
}
