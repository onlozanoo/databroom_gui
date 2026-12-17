import { useTranslation } from "react-i18next";

import { isLanguage, LANGUAGES, setLanguage } from "../i18n";
import { useTheme, type ThemePreference } from "../theme/theme";
import styles from "./PreferencesControls.module.css";

const THEMES: { value: ThemePreference; key: string }[] = [
  { value: "light", key: "settings.themeLight" },
  { value: "dark", key: "settings.themeDark" },
  { value: "system", key: "settings.themeSystem" },
];

/** Theme and language as radio groups (Home > Settings). */
export function PreferencesControls() {
  const { t, i18n } = useTranslation();
  const preference = useTheme((state) => state.preference);
  const setPreference = useTheme((state) => state.setPreference);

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
    </div>
  );
}
