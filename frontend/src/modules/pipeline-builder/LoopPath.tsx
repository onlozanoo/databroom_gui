/** The way from the inside of a loop back to its workflow, and the round that is seen in there. */
import { ArrowLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { Scalar } from "../../api/parameters";
import { valueText } from "../../parameters/values";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import type { KnownRounds } from "./loops";
import styles from "./Loops.module.css";

/** Which round of a loop is run when it is only one. ``chosen``: undefined for the first one, whatever it is. */
export function RoundPicker({ known, chosen, onChange, label, hideLabel }: {
  /** Null: they are known once one of them runs. */
  known: KnownRounds | null;
  chosen: Scalar | undefined;
  onChange: (value: Scalar | undefined) => void;
  label: string;
  hideLabel?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const values = known?.values ?? [];
  const written = (value: Scalar) => JSON.stringify(value);
  const others = values.slice(1);
  const gone = chosen !== undefined && !values.includes(chosen);
  return (
    <span className={styles.round}>
      <label htmlFor={id} className={hideLabel ? "visually-hidden" : forms.label}>{label}</label>
      <select
        id={id}
        className={forms.input}
        value={chosen === undefined || (values.length > 0 && chosen === values[0]) ? "" : written(chosen)}
        onChange={(event) => onChange(event.target.value ? JSON.parse(event.target.value) as Scalar : undefined)}
      >
        <option value="">{values.length ? `1 · ${valueText(t, values[0])}` : t("loops.firstRound")}</option>
        {others.map((value, index) => (
          <option key={written(value)} value={written(value)}>{`${index + 2} · ${valueText(t, value)}`}</option>
        ))}
        {gone && <option value={written(chosen)}>{valueText(t, chosen)}</option>}
      </select>
      <span className={forms.hint}>
        {!known ? t("loops.roundsLater")
          : t("loops.ofRounds", { count: known.total, total: new Intl.NumberFormat(i18n.language).format(known.total) })}
      </span>
    </span>
  );
}

export function LoopPath({ workflow, loop, known, chosen, onRound, onLeave, problem }: {
  /** Their names. */
  workflow: string;
  loop: string;
  known: KnownRounds | null;
  chosen: Scalar | undefined;
  onRound: (value: Scalar | undefined) => void;
  onLeave: () => void;
  /** Why none of its rounds can run. */
  problem: string | null;
}) {
  const { t } = useTranslation();
  const here = useRef<HTMLElement>(null);
  // what had the focus is gone: it goes to where one is now
  useEffect(() => here.current?.focus({ preventScroll: true }), []);
  return (
    <div className={styles.path}>
      <nav aria-label={t("loops.path")}>
        <ol>
          <li>
            <button type="button" className={buttons.button} onClick={onLeave}>
              <ArrowLeft size={14} aria-hidden="true" />
              {workflow}
            </button>
            <ChevronRight size={14} aria-hidden="true" />
          </li>
          <li><strong ref={here} tabIndex={-1} aria-current="page">{t("loops.insideOf", { name: loop })}</strong></li>
        </ol>
      </nav>
      <RoundPicker known={known} chosen={chosen} onChange={onRound} label={t("loops.roundSeen")} />
      {problem && <p role="status" className={styles.closed}>{problem}</p>}
    </div>
  );
}
