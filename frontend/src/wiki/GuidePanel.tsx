import { ExternalLink, ListTree, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ModuleDefinition } from "../modules/types";
import { rem } from "../theme/scale";
import buttons from "../ui/buttons.module.css";
import { BUTTON, PANEL } from "./Guide";
import { GuideResizer } from "./GuideResizer";
import { addressOf, INDEX, wikiOf, type Place } from "./pages";
import { Article, Contents } from "./Reader";
import { useGuide } from "./store";
import styles from "./Wiki.module.css";

/** The guide of a module, to read it while working (``GuideDock``). */
export function GuidePanel({ module }: { module: ModuleDefinition }) {
  const { t } = useTranslation();
  const { width, pages, anchor, visit, show, hide } = useGuide();
  /** The visit in which the contents were opened: what is asked for next, also from outside, is seen. */
  const [listedAt, setListedAt] = useState<number | null>(null);
  const listing = listedAt === visit;
  const [search, setSearch] = useState("");
  const place = { page: pages[module.id] ?? INDEX, anchor };
  const close = () => {
    hide(module.id);
    document.getElementById(BUTTON)?.focus();
  };
  const reader = {
    module: module.id, wiki: wikiOf(module.id)!, place,
    onGo: (to: Place) => show(module.id, to),
  };
  return (
    <div className={styles.dock}>
      <section
        id={PANEL}
        className={styles.panel}
        style={{ width: rem(width) }}
        aria-label={t("guide.of", { module: t(module.titleKey) })}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          close();
        }}
      >
        <header className={styles.header}>
          <button type="button" className={buttons.button} aria-expanded={listing} onClick={() => setListedAt(listing ? null : visit)}>
            <ListTree size={14} aria-hidden="true" />
            {t("guide.contents")}
          </button>
          <a
            className={`${buttons.icon} ${styles.away}`}
            href={addressOf(module.id, { page: place.page })}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("guide.newTab")}
            title={t("guide.newTab")}
          >
            <ExternalLink size={16} aria-hidden="true" />
          </a>
          <button type="button" className={buttons.icon} aria-label={t("guide.close")} title={t("guide.close")} onClick={close}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className={styles.body}>
          {listing ? <Contents {...reader} search={search} onSearch={setSearch} /> : <Article {...reader} visit={visit} />}
        </div>
      </section>
      <GuideResizer />
    </div>
  );
}
