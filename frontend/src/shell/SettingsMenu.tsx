import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";

import { isLanguage, LANGUAGES, setLanguage } from "../i18n";
import { SCALES, useScale, type ScalePreference } from "../theme/scale";
import { useTheme, type ThemePreference } from "../theme/theme";
import { useScaleText } from "./scaleText";
import styles from "./SettingsMenu.module.css";

const THEMES: { value: ThemePreference; key: string }[] = [
  { value: "light", key: "settings.themeLight" },
  { value: "dark", key: "settings.themeDark" },
  { value: "system", key: "settings.themeSystem" },
];

export function SettingsMenu({ label }: { label?: string }) {
  const { t, i18n } = useTranslation();
  const text = label ?? t("topbar.settings");
  const preference = useTheme((state) => state.preference);
  const setPreference = useTheme((state) => state.setPreference);
  const size = useScale((state) => state.preference);
  const setSize = useScale((state) => state.setPreference);
  const sizeText = useScaleText();

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className={styles.trigger} aria-label={text}>
        <Settings size={16} aria-hidden="true" />
        <span>{text}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={styles.content} align="end" sideOffset={6}>
          <DropdownMenu.Label className={styles.label}>{t("settings.theme")}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={preference}
            onValueChange={(value) => setPreference(value as ThemePreference)}
          >
            {THEMES.map((theme) => (
              <DropdownMenu.RadioItem key={theme.value} value={theme.value} className={styles.item}>
                <DropdownMenu.ItemIndicator className={styles.indicator}>
                  <Check size={14} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
                {t(theme.key)}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>

          <DropdownMenu.Separator className={styles.separator} />

          <DropdownMenu.Label className={styles.label}>{t("settings.scale")}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={size} onValueChange={(value) => setSize(value as ScalePreference)}>
            {SCALES.map((value) => (
              <DropdownMenu.RadioItem key={value} value={value} className={styles.item}>
                <DropdownMenu.ItemIndicator className={styles.indicator}>
                  <Check size={14} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
                {sizeText(value)}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>

          <DropdownMenu.Separator className={styles.separator} />

          <DropdownMenu.Label className={styles.label}>{t("settings.language")}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={i18n.language}
            onValueChange={(value) => {
              if (isLanguage(value)) setLanguage(value);
            }}
          >
            {Object.entries(LANGUAGES).map(([code, name]) => (
              <DropdownMenu.RadioItem key={code} value={code} className={styles.item} lang={code}>
                <DropdownMenu.ItemIndicator className={styles.indicator}>
                  <Check size={14} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
                {name}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
