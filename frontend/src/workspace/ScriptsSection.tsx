import { FileCode, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useReadScript, useRemoveScript } from "../api/code";
import { useProject } from "../api/projects";
import { errorText } from "../i18n/errors";
import { useCodeView } from "../modules/data-cleaning/code/store";
import panel from "../shell/SidePanel.module.css";
import styles from "./Workspace.module.css";

/** Scripts saved in the project's scripts/ folder: open one in the Code tab, take one out of the list. */
export function ScriptsSection() {
  const { t } = useTranslation();
  const project = useProject();
  const read = useReadScript();
  const remove = useRemoveScript();
  const openScript = useCodeView((state) => state.openScript);
  const opened = useCodeView((state) => state.script);
  const closeScript = useCodeView((state) => state.closeScript);
  const scripts = (project.data?.manifest.scripts ?? []).filter((entry) => entry.id);

  const open = async (scriptId: string) => {
    try {
      const { script, code } = await read.mutateAsync(scriptId);
      openScript({
        id: script.id!,
        name: script.name ?? script.path,
        path: script.path,
        language: script.language ?? "broom",
        code,
        saved: code,
      });
    } catch {
      // shown below
    }
  };

  return (
    <section className={panel.section} aria-labelledby="ws-scripts">
      <h2 id="ws-scripts" className={panel.heading}>
        {t("workspace.scripts")}
      </h2>
      {scripts.length === 0 ? (
        <p className={panel.empty}>{t("workspace.empty")}</p>
      ) : (
        <ul className={styles.list} aria-label={t("workspace.scripts")}>
          {scripts.map((script) => {
            const name = script.name ?? script.path;
            const extension = script.path.slice(script.path.lastIndexOf("."));
            const active = opened?.id === script.id;
            return (
              <li key={script.id} className={`${styles.item} ${active ? styles.active : ""}`}>
                <button
                  type="button"
                  className={styles.itemButton}
                  aria-label={t("code.openScript", { name })}
                  aria-current={active ? "true" : undefined}
                  title={script.path}
                  onClick={() => void open(script.id!)}
                >
                  <FileCode size={14} aria-hidden="true" />
                  <span className={styles.itemName}>{name}</span>
                  <span className={styles.itemMeta}>{extension}</span>
                </button>
                <button
                  type="button"
                  className={styles.smallIcon}
                  aria-label={t("code.removeScript", { name })}
                  title={t("code.removeScript", { name })}
                  disabled={remove.isPending}
                  onClick={() =>
                    void remove.mutateAsync(script.id!).then(() => active && closeScript(), () => undefined)
                  }
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {(read.isError || remove.isError) && (
        <p role="alert" className={styles.warning}>
          {errorText(t, read.error ?? remove.error)}
        </p>
      )}
    </section>
  );
}
