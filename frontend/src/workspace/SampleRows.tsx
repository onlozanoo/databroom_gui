import { useId } from "react";
import { useTranslation } from "react-i18next";

import forms from "../ui/forms.module.css";
import { nearestStop, readDraft, SAMPLE_TAKES, sliderStops, type SampleDraft } from "./sampleDraft";
import styles from "./SampleRows.module.css";

interface SampleRowsProps {
  /** Rows of the file; null when they are not known without reading it whole. */
  total: number | null;
  value: SampleDraft;
  onChange: (value: SampleDraft) => void;
}

/**
 * Which rows of a large file to work on: how many, with a slider (round numbers, then "all") and a box for any
 * number, and whether they are the first, the last or random ones. The box rules: the slider only writes in it,
 * and follows what is typed without changing it.
 */
export function SampleRows({ total, value, onChange }: SampleRowsProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const number = new Intl.NumberFormat(i18n.language);
  const stops = sliderStops(total);
  const everything = total === null ? t("sample.all") : number.format(total);
  const request = readDraft(value, total, t("sample.all"));
  const all = request?.rows === 0;
  const position = request ? nearestStop(request.rows, stops) : 0;
  const invalid = request === null;

  return (
    <fieldset className={styles.block}>
      <legend className={forms.label}>{t("sample.legend")}</legend>
      <div className={styles.amount}>
        <input
          type="range"
          className={styles.slider}
          aria-label={t("sample.slider")}
          aria-valuetext={all || invalid ? everything : number.format(stops[position])}
          min={0}
          max={stops.length}
          step={1}
          value={position}
          onChange={(event) => {
            const index = Number(event.target.value);
            onChange({ ...value, text: index >= stops.length ? everything : number.format(stops[index]) });
          }}
        />
        <input
          type="text"
          inputMode="numeric"
          className={`${forms.input} ${styles.box}`}
          aria-label={t("sample.box")}
          aria-invalid={invalid}
          aria-describedby={`${id}-total ${id}-message`}
          value={value.text}
          onChange={(event) => onChange({ ...value, text: event.target.value })}
        />
      </div>
      <div className={styles.scale}>
        <span aria-hidden="true">{stops.length > 0 ? number.format(stops[0]) : ""}</span>
        <span aria-hidden="true">{t("sample.all")}</span>
        <span id={`${id}-total`} className={styles.total}>
          {total === null ? t("sample.totalUnknown") : t("sample.total", { total: number.format(total) })}
        </span>
      </div>
      <p id={`${id}-message`} role="status" className={invalid ? styles.invalid : styles.message}>
        {invalid ? t("sample.invalid") : all ? t("sample.allHint") : ""}
      </p>

      <div className={styles.takes} role="radiogroup" aria-label={t("sample.which")}>
        {SAMPLE_TAKES.map((take) => (
          <label key={take} className={all ? `${styles.take} ${styles.off}` : styles.take}>
            <input
              type="radio"
              name={`${id}-take`}
              value={take}
              checked={value.take === take}
              disabled={all}
              onChange={() => onChange({ ...value, take })}
            />
            <span>{t(`sample.take_${take}`)}</span>
          </label>
        ))}
      </div>
      {!all && <p className={forms.hint}>{t(`sample.hint_${value.take}`)}</p>}
      {!all && <p className={forms.hint}>{t("sample.exportHint")}</p>}
    </fieldset>
  );
}
