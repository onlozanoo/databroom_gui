/** The field of a value, for its type. */
import { useId } from "react";
import { useTranslation } from "react-i18next";

import type { Parameter } from "../api/parameters";
import forms from "../ui/forms.module.css";
import styles from "./Parameters.module.css";
import { valueText, type Draft, type ValueError } from "./values";

export function ValueField({ label, parameter, draft, onChange, error, hint, disabled }: {
  label: string;
  parameter: Pick<Parameter, "type" | "min" | "max" | "choices" | "nullable">;
  draft: Draft;
  onChange: (draft: Draft) => void;
  error?: ValueError;
  hint?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { type, min, max, choices, nullable } = parameter;
  const options = choices ?? (type === "bool" ? [true, false] : null);
  const common = {
    id,
    className: forms.input,
    disabled: disabled || draft.empty,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined,
    value: draft.text,
    onChange: (event: { target: { value: string } }) => onChange({ text: event.target.value, empty: false }),
  };
  return (
    <div className={forms.field} data-invalid={error ? "" : undefined}>
      <label className={forms.label} htmlFor={id}>{label}</label>
      {options ? (
        <select {...common}>
          <option value="">{t("parameters.choose")}</option>
          {options.map((option) => <option key={String(option)} value={String(option)}>{valueText(t, option)}</option>)}
        </select>
      ) : type === "date" ? <input {...common} type="date" min={min} max={max} />
        : type === "string" ? <input {...common} />
        : <input {...common} type="number" step={type === "integer" ? 1 : "any"} min={min} max={max} />}
      {nullable && (
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={draft.empty}
            disabled={disabled}
            onChange={(event) => onChange({ ...draft, empty: event.target.checked })}
          />
          {t("parameters.asNull")}
        </label>
      )}
      {hint && <p id={`${id}-hint`} className={forms.hint}>{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className={forms.error}>{t(`operations.errors.${error.code}`, { limit: error.limit })}</p>}
    </div>
  );
}
