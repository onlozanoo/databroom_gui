import { useId } from "react";
import { useTranslation } from "react-i18next";

import buttons from "../ui/buttons.module.css";
import forms from "../ui/forms.module.css";
import { nearestStop, newSeed, parseSeed, readRows, SAMPLE_TAKES, sliderStops, type SampleDraft } from "./sampleDraft";
import styles from "./SampleRows.module.css";

interface SampleRowsProps {
  /** Rows of the file; null when they are not known without reading it whole. */
  total: number | null;
  value: SampleDraft;
  onChange: (value: SampleDraft) => void;
  /** The rows of the file are being counted: nothing can be chosen yet. */
  counting?: boolean;
  /** The rows are of each of several files, not of one. */
  each?: boolean;
}

/**
 * Which rows of a file to work on: how many, with a slider (round numbers, then "all") and a box for any number,
 * and whether they are the first, the last or random ones (the seed gives the same random ones again). The box
 * rules: the slider only writes in it, and follows what is typed without changing it.
 */
export function SampleRows({ total, value, onChange, counting = false, each = false }: SampleRowsProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const number = new Intl.NumberFormat(i18n.language);
  const stops = sliderStops(total);
  const everything = total ? number.format(total) : t("sample.all");
  const rows = readRows(value.text, total, t("sample.all"));
  const all = rows === 0;
  const position = rows === null ? 0 : nearestStop(rows, stops);
  const invalid = rows === null && !counting;
  const fixed = all || counting; // which rows makes no difference, or is not known yet
  const random = value.take === "random" && !fixed;
  const invalidSeed = random && parseSeed(value.seed) === null;
  const message = counting ? t("sample.counting") : invalid ? t("sample.invalid") : all ? t("sample.allHint") : "";

  return (
    <fieldset className={styles.block}>
      <legend className={forms.label}>{t("sample.legend")}</legend>
      <div className={styles.amount}>
        <input
          type="range"
          className={styles.slider}
          aria-label={t("sample.slider")}
          aria-valuetext={all || invalid ? everything : number.format(stops[position] ?? rows)}
          min={0}
          max={stops.length}
          step={1}
          value={position}
          disabled={counting || stops.length === 0}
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
          value={counting ? "" : value.text}
          placeholder={counting ? "…" : undefined}
          disabled={counting}
          onChange={(event) => onChange({ ...value, text: event.target.value })}
        />
      </div>
      <div className={styles.scale}>
        <span aria-hidden="true">{stops.length > 0 && !counting ? number.format(stops[0]) : ""}</span>
        <span aria-hidden="true">{counting ? "" : t("sample.all")}</span>
        <span id={`${id}-total`} className={styles.total}>
          {counting
            ? ""
            : total === null
              ? t(each ? "sample.ofEach" : "sample.totalUnknown")
              : t("sample.total", { total: number.format(total) })}
        </span>
      </div>
      <p id={`${id}-message`} role="status" className={invalid ? styles.invalid : styles.message}>
        {message}
      </p>

      <div className={styles.takes} role="radiogroup" aria-label={t("sample.which")}>
        {SAMPLE_TAKES.map((take) => (
          <label key={take} className={fixed ? `${styles.take} ${styles.off}` : styles.take}>
            <input
              type="radio"
              name={`${id}-take`}
              value={take}
              checked={value.take === take}
              disabled={fixed}
              onChange={() => onChange({ ...value, take })}
            />
            <span>{t(`sample.take_${take}`)}</span>
          </label>
        ))}
      </div>
      {random && (
        <>
          <div className={styles.seed}>
            <label htmlFor={`${id}-seed`}>{t("sample.seed")}</label>
            <input
              id={`${id}-seed`}
              type="text"
              inputMode="numeric"
              className={`${forms.input} ${styles.box}`}
              aria-invalid={invalidSeed}
              aria-describedby={`${id}-seed-hint`}
              value={value.seed}
              onChange={(event) => onChange({ ...value, seed: event.target.value })}
            />
            <button type="button" className={buttons.button} onClick={() => onChange({ ...value, seed: newSeed() })}>
              {t("sample.newSeed")}
            </button>
          </div>
          <p id={`${id}-seed-hint`} className={invalidSeed ? styles.invalid : forms.hint}>
            {t(invalidSeed ? "sample.seedInvalid" : "sample.seedHint")}
          </p>
        </>
      )}
      {!fixed && <p className={forms.hint}>{t(`sample.hint_${value.take}`)}</p>}
      {!fixed && <p className={forms.hint}>{t("sample.exportHint")}</p>}
    </fieldset>
  );
}
