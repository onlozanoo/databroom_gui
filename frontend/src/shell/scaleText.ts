import { useTranslation } from "react-i18next";

import { resolveScale, type ScalePreference } from "../theme/scale";

/** The name of a size of the interface: "90 %", or "Automatic" with the one it gives on this screen. */
export function useScaleText(): (value: ScalePreference) => string {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, { style: "percent" });
  return (value) =>
    t(value === "auto" ? "settings.scaleAuto" : "settings.scaleFixed", {
      percent: format.format(resolveScale(value, window.screen.height)),
    });
}
