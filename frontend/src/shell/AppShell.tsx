import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { findModule } from "../modules/registry";
import styles from "./AppShell.module.css";
import { SidePanel } from "./SidePanel";
import { StatusBar } from "./StatusBar";
import { TopBar } from "./TopBar";

/** Fixed layout (DESIGN_GUIDE section 5): top bar, workspace panel, active module, status bar. */
export function AppShell() {
  const { t } = useTranslation();
  const { moduleId } = useParams();
  const module = findModule(moduleId);

  return (
    <div className={styles.shell}>
      <TopBar />
      <SidePanel Context={module?.Context} />
      <main className={styles.main}>
        {module ? (
          <module.Main />
        ) : (
          <p role="alert" className={styles.notFound}>
            {t("modules.notFound", { id: moduleId })}
          </p>
        )}
      </main>
      <StatusBar />
    </div>
  );
}
