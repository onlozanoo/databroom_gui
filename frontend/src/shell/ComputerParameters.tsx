/** The parameters of this computer: values that any workflow of any project can use by name. */
import { useTranslation } from "react-i18next";

import { useComputerParameters, useSetComputerParameters } from "../api/parameters";
import { errorText } from "../i18n/errors";
import { ParameterList } from "../parameters/ParameterList";
import forms from "../ui/forms.module.css";
import styles from "./PreferencesControls.module.css";

export function ComputerParameters() {
  const { t } = useTranslation();
  const { data, error } = useComputerParameters();
  const save = useSetComputerParameters();
  return (
    <fieldset className={styles.group}>
      <legend className={styles.legend}>{t("parameters.title_global")}</legend>
      <p className={styles.hint}>{t("parameters.intro_global")}</p>
      {data && (
        <ParameterList
          of="global"
          items={data}
          onSave={(items) => save.mutateAsync(items).then(() => null, (failure: unknown) => errorText(t, failure))}
        />
      )}
      {error && <p role="alert" className={forms.error}>{errorText(t, error)}</p>}
    </fieldset>
  );
}
