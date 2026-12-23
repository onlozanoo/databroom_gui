import { useTranslation } from "react-i18next";
import { create } from "zustand";

import { useProject, useSelectModule } from "../../api/projects";
import styles from "../../ui/Profile.module.css";

const TABS = ["data", "profile", "schema"] as const;
export type CleaningTab = (typeof TABS)[number];

interface CleaningTabState {
  /** Path of the project whose view was chosen. */
  project: string | null;
  tab: CleaningTab;
}

export const useCleaningTab = create<CleaningTabState>(() => ({ project: null, tab: "data" }));

/** The view shown for the active dataset; it stays when the dataset or the module changes. A project opens with the
 *  view it was left in. */
export function useShownTab(): CleaningTab {
  const project = useProject().data;
  const { project: chosenIn, tab } = useCleaningTab();
  if (project && chosenIn === project.path) return tab;
  return TABS.find((item) => item === project?.manifest.ui.active_view) ?? "data";
}

export const CLEANING_PANEL_ID = "cleaning-tabpanel";
export const cleaningTabId = (tab: CleaningTab) => `cleaning-tab-${tab}`;

/** Data | Profile | Schema of the active dataset (arrow keys, Home and End move between them). */
export function ModuleTabs() {
  const { t } = useTranslation();
  const project = useProject().data;
  const active = useShownTab();
  const remember = useSelectModule();
  const show = (tab: CleaningTab) => {
    if (!project || tab === active) return;
    useCleaningTab.setState({ project: project.path, tab });
    remember.mutate({ moduleId: "data-cleaning", view: tab });
  };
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
