import { useTranslation } from "react-i18next";

import { limitText } from "../code/RunParts";
import { RUN_TIMEOUTS, useCodeWorkspace } from "../code/store";
import { isLanguage, LANGUAGES, setLanguage } from "../i18n";
import { SCALES, useScale } from "../theme/scale";
import { useTheme, type ThemePreference } from "../theme/theme";
import { ENGINES, useWorkspaceDialogs } from "../workspace/store";
import { ComputerParameters } from "./ComputerParameters";
import styles from "./PreferencesControls.module.css";
import { ResourceSettings } from "./ResourceSettings";
import { useScaleText } from "./scaleText";

const THEMES: { value: ThemePreference; key: string }[] = [
  { value: "light", key: "settings.themeLight" },
  { value: "dark", key: "settings.themeDark" },
  { value: "system", key: "settings.themeSystem" },
];

/** Theme, size, language, the engine offered when importing, the time limit of runs and what the workflows may use (Home >
 * Settings). */
export function PreferencesControls() {
  const { t, i18n } = useTranslation();
  const preference = useTheme((state) => state.preference);
  const setPreference = useTheme((state) => state.setPreference);
  const size = useScale((state) => state.preference);
  const setSize = useScale((state) => state.setPreference);
  const sizeText = useScaleText();
  const runTimeout = useCodeWorkspace((state) => state.runTimeout);
  const setRunTimeout = useCodeWorkspace((state) => state.setRunTimeout);
  const defaultEngine = useWorkspaceDialogs((state) => state.defaultEngine);
  const setDefaultEngine = useWorkspaceDialogs((state) => state.setDefaultEngine);

  return (
    <div className={styles.groups}>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>{t("settings.theme")}</legend>
        {THEMES.map((theme) => (
          <label key={theme.value} className={styles.option}>
            <input
              type="radio"
              name="theme"
              value={theme.value}
              checked={preference === theme.value}
              onChange={() => setPreference(theme.value)}
            />
            {t(theme.key)}
          </label>
        ))}
      </fieldset>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>{t("settings.scale")}</legend>
        <p className={styles.hint}>{t("settings.scaleHint")}</p>
        {SCALES.map((value) => (
          <label key={value} className={styles.option}>
            <input type="radio" name="scale" value={value} checked={size === value} onChange={() => setSize(value)} />
            {sizeText(value)}
          </label>
        ))}
      </fieldset>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>{t("settings.language")}</legend>
        {Object.entries(LANGUAGES).map(([code, name]) => (
          <label key={code} className={styles.option} lang={code}>
            <input
              type="radio"
              name="language"
              value={code}
              checked={i18n.language === code}
              onChange={() => isLanguage(code) && setLanguage(code)}
            />
            {name}
          </label>
        ))}
      </fieldset>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>{t("settings.engine")}</legend>
        <p className={styles.hint}>{t("settings.engineHint")}</p>
        {ENGINES.map((engine) => (
          <label key={engine} className={styles.option}>
            <input
              type="radio"
              name="engine"
              value={engine}
              checked={defaultEngine === engine}
              onChange={() => setDefaultEngine(engine)}
            />
            {t(`engine.${engine}`)}
          </label>
        ))}
      </fieldset>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>{t("runs.timeoutPreference")}</legend>
        <p className={styles.hint}>{t("runs.timeoutHint")}</p>
        {RUN_TIMEOUTS.map((seconds) => (
          <label key={seconds} className={styles.option}>
            <input
              type="radio"
              name="run-timeout"
              value={seconds}
              checked={runTimeout === seconds}
              onChange={() => setRunTimeout(seconds)}
            />
            {limitText(t, seconds)}
          </label>
        ))}
      </fieldset>
      <ComputerParameters />
      <ResourceSettings />
    </div>
  );
}
