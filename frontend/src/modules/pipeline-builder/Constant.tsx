/** A value written in the place of a name: its type and what it is. */
import { useTranslation } from "react-i18next";

import type { ParameterType } from "../../api/parameters";
import type { ParameterDraft } from "../../parameters/ParameterFields";
import { toDraft, type ValueError } from "../../parameters/values";
import { ValueField } from "../../parameters/ValueField";
import forms from "../../ui/forms.module.css";

export function Constant({ draft, types, onChange, error }: {
  draft: ParameterDraft; types: ParameterType[]; onChange: (draft: ParameterDraft) => void; error?: ValueError;
}) {
  const { t } = useTranslation();
  return (
    <>
      <label className={forms.field}>
        <span className={forms.label}>{t("parameters.type")}</span>
        <select
          className={forms.input}
          value={draft.type}
          onChange={(event) => onChange({ ...draft, type: event.target.value as ParameterType, value: toDraft(undefined) })}
        >
          {types.map((type) => <option key={type} value={type}>{t(`parameters.type_${type}`)}</option>)}
        </select>
      </label>
      <ValueField
        label={t("parameters.value")}
        parameter={{ type: draft.type }}
        draft={draft.value}
        onChange={(value) => onChange({ ...draft, value })}
        error={error}
      />
    </>
  );
}
