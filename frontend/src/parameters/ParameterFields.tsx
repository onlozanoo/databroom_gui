/** Writing a parameter: its name, its type, the value it has and, in a workflow, the rules of that value. */
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { PARAMETER_TYPES, type Parameter, type ParameterType, type Scalar } from "../api/parameters";
import forms from "../ui/forms.module.css";
import styles from "./Parameters.module.css";
import { readDraft, toDraft, type Draft, type ValueError } from "./values";
import { ValueField } from "./ValueField";

export interface ParameterDraft {
  id: string;
  type: ParameterType;
  /** It has a value of its own; else it takes that of the project, of the computer or of each run. */
  own: boolean;
  value: Draft;
  description: string;
  nullable: boolean;
  locked: boolean;
  min: string;
  max: string;
  /** One in each line. */
  choices: string;
  /** What this version does not write goes back as it was. */
  rest: Record<string, unknown>;
}

type Errors = Partial<Record<"id" | "value" | "min" | "max" | "choices", ValueError>>;

const WITH_LIMITS: ParameterType[] = ["float", "integer", "date"];

export function draftOf(parameter?: Partial<Parameter>): ParameterDraft {
  const {
    id = "", type = "float", default: value, description = "", nullable = false, locked = false, min, max, choices, ...rest
  } = parameter ?? {};
  return {
    id, type, own: !parameter?.id || value !== undefined, value: toDraft(value), description, nullable, locked,
    min: min === undefined ? "" : String(min), max: max === undefined ? "" : String(max),
    choices: (choices ?? []).map(String).join("\n"), rest,
  };
}

/** The parameter a draft says, or what is wrong with its fields. */
export function readParameter(draft: ParameterDraft): { parameter: Parameter | null; errors: Errors } {
  const errors: Errors = {};
  const { type } = draft;
  const part = (text: string, name: keyof Errors): Scalar | undefined => {
    const read = readDraft({ type }, { text, empty: false });
    if (read.error) errors[name] = read.error;
    return read.value;
  };
  const id = draft.id.trim();
  if (!id) errors.id = { code: "required" };
  const parameter: Parameter = { ...draft.rest, id, type };
  if (WITH_LIMITS.includes(type)) {
    if (draft.min.trim()) parameter.min = part(draft.min, "min") as number | string;
    if (draft.max.trim()) parameter.max = part(draft.max, "max") as number | string;
  }
  const choices = draft.choices.split("\n").map((line) => line.trim()).filter(Boolean);
  if (type !== "bool" && choices.length) parameter.choices = choices.map((line) => part(line, "choices") as Scalar);
  if (draft.nullable) parameter.nullable = true;
  if (draft.locked) parameter.locked = true;
  if (draft.description.trim()) parameter.description = draft.description.trim();
  if (draft.own) {
    const read = readDraft(parameter, draft.nullable ? draft.value : { ...draft.value, empty: false });
    if (read.error) errors.value = read.error;
    else parameter.default = read.value;
  }
  return { parameter: Object.keys(errors).length ? null : parameter, errors };
}

/** ``rules``: the parameter is of a workflow. ``types``: the ones it can be. ``fixed``: its name cannot change. */
export function ParameterFields({ draft, onChange, errors, rules = false, types = PARAMETER_TYPES, fixed = false }: {
  draft: ParameterDraft;
  onChange: (draft: ParameterDraft) => void;
  errors: Errors;
  rules?: boolean;
  types?: readonly ParameterType[];
  fixed?: boolean;
}) {
  const { t } = useTranslation();
  const [more, setMore] = useState(() => Boolean(draft.min || draft.max || draft.choices || draft.nullable || draft.locked));
  const set = (change: Partial<ParameterDraft>) => onChange({ ...draft, ...change });
  const failed = (error: ValueError | undefined) => error
    && <span role="alert" className={forms.error}>{t(`operations.errors.${error.code}`, { limit: error.limit })}</span>;
  const limit = (name: "min" | "max") => (
    <label className={forms.field}>
      <span className={forms.label}>{t(`parameters.${name}`)}</span>
      <input
        className={forms.input}
        type={draft.type === "date" ? "date" : "number"}
        step={draft.type === "date" ? undefined : "any"}
        value={draft[name]}
        onChange={(event) => set({ [name]: event.target.value })}
      />
      {failed(errors[name])}
    </label>
  );
  return (
    <>
      <div className={styles.pair}>
        <label className={forms.field}>
          <span className={forms.label}>{t("parameters.name")}</span>
          <input
            className={forms.input}
            value={draft.id}
            readOnly={fixed}
            aria-invalid={errors.id ? true : undefined}
            onChange={(event) => set({ id: event.target.value })}
          />
          {failed(errors.id)}
        </label>
        <label className={forms.field}>
          <span className={forms.label}>{t("parameters.type")}</span>
          <select
            className={forms.input}
            value={draft.type}
            onChange={(event) => set({
              type: event.target.value as ParameterType, value: toDraft(undefined), min: "", max: "", choices: "",
            })}
          >
            {types.map((type) => <option key={type} value={type}>{t(`parameters.type_${type}`)}</option>)}
          </select>
        </label>
      </div>
      {!fixed && <p className={forms.hint}>{t("parameters.nameHint")}</p>}
      {rules && (
        <label className={forms.field}>
          <span className={forms.label}>{t("parameters.comes")}</span>
          <select
            className={forms.input}
            value={draft.own ? "own" : "outside"}
            onChange={(event) => set({ own: event.target.value === "own" })}
          >
            <option value="own">{t("parameters.comes_own")}</option>
            <option value="outside">{t("parameters.comes_outside")}</option>
          </select>
        </label>
      )}
      {draft.own ? (
        <ValueField
          label={t("parameters.value")}
          parameter={{ type: draft.type, nullable: draft.nullable }}
          draft={draft.value}
          onChange={(value) => set({ value })}
          error={errors.value}
        />
      ) : <p className={forms.hint}>{t("parameters.outsideHint")}</p>}
      <label className={forms.field}>
        <span className={forms.label}>{t("parameters.description")}</span>
        <input className={forms.input} value={draft.description} onChange={(event) => set({ description: event.target.value })} />
      </label>
      {rules && (
        <details open={more} onToggle={(event) => setMore(event.currentTarget.open)}>
          <summary>{t("parameters.rules")}</summary>
          {WITH_LIMITS.includes(draft.type) && <div className={styles.pair}>{limit("min")}{limit("max")}</div>}
          {draft.type !== "bool" && (
            <label className={forms.field}>
              <span className={forms.label}>{t("parameters.choices")}</span>
              <textarea
                className={forms.input}
                rows={3}
                value={draft.choices}
                onChange={(event) => set({ choices: event.target.value })}
              />
              {failed(errors.choices)}
            </label>
          )}
          <label className={styles.check}>
            <input type="checkbox" checked={draft.nullable} onChange={(event) => set({ nullable: event.target.checked })} />
            {t("parameters.nullable")}
          </label>
          <label className={styles.check}>
            <input type="checkbox" checked={draft.locked} onChange={(event) => set({ locked: event.target.checked })} />
            {t("parameters.locked")}
          </label>
        </details>
      )}
    </>
  );
}
