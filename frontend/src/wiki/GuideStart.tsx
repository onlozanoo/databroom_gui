import { BookOpen } from "lucide-react";
import { useTranslation } from "react-i18next";

import buttons from "../ui/buttons.module.css";
import { ExampleButton } from "./ExampleButton";
import { wikiOf } from "./pages";
import { useGuide } from "./store";
import styles from "./Wiki.module.css";

/** Where a module has nothing yet: its guide for who starts, and its example project. */
export function GuideStart({ module }: { module: string }) {
  const { t } = useTranslation();
  const show = useGuide((state) => state.show);
  const wiki = wikiOf(module);
  if (!wiki) return null;
  return (
    <div className={styles.start}>
      <p>{t("guide.firstTime")}</p>
      <button type="button" className={buttons.button} onClick={() => show(module, { page: wiki.start })}>
        <BookOpen size={14} aria-hidden="true" />
        {t("guide.start")}
      </button>
      <ExampleButton module={module} page={wiki.start} />
    </div>
  );
}
