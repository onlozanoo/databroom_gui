import { useTranslation } from "react-i18next";
import { create } from "zustand";

import styles from "./Profile.module.css";

const TABS = ["data", "profile", "schema"] as const;
export type CleaningTab = (typeof TABS)[number];

interface CleaningTabState {
  tab: CleaningTab;
  show: (tab: CleaningTab) => void;
}

/** The view shown for the active dataset; it stays when the dataset or the module changes. */
export const useCleaningTab = create<CleaningTabState>((set) => ({
  tab: "data",
  show: (tab) => set({ tab }),
}));

export const CLEANING_PANEL_ID = "cleaning-tabpanel";
export const cleaningTabId = (tab: CleaningTab) => `cleaning-tab-${tab}`;

/** Data | Profile | Schema of the active dataset (arrow keys, Home and End move between them). */
export function ModuleTabs() {
  const { t } = useTranslation();
  const { tab: active, show } = useCleaningTab();
  const go = (tab: CleaningTab) => {
    show(tab);
    document.getElementById(cleaningTabId(tab))?.focus();
  };
  return (
    <div className={styles.tabs} role="tablist" aria-label={t("profile.tabs")}>
      {TABS.map((tab, index) => (
        <button
          key={tab}
          type="button"
          role="tab"
          id={cleaningTabId(tab)}
          aria-selected={tab === active}
          aria-controls={CLEANING_PANEL_ID}
          tabIndex={tab === active ? 0 : -1}
          className={styles.tab}
          onClick={() => show(tab)}
          onKeyDown={(event) => {
            const target = {
              ArrowRight: TABS[(index + 1) % TABS.length],
              ArrowLeft: TABS[(index + TABS.length - 1) % TABS.length],
              Home: TABS[0],
              End: TABS[TABS.length - 1],
            }[event.key];
            if (!target) return;
            event.preventDefault();
            go(target);
          }}
        >
          {t(`profile.tab_${tab}`)}
        </button>
      ))}
    </div>
  );
}
