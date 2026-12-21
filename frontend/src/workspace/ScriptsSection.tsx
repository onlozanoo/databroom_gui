import { FileCode, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { useReadScript, useRemoveScript } from "../api/code";
import { useProject } from "../api/projects";
import { CODE_MODULE_ID, scriptTab, useCodeWorkspace } from "../code/store";
import { errorText } from "../i18n/errors";
import panel from "../shell/SidePanel.module.css";
import styles from "./Workspace.module.css";

/**
 * Scripts saved in the project's scripts/ folder. While the Code module is open a script opens in an editor
 * tab there; elsewhere the list only shows them (this section never switches modules). A script can be taken
 * out of the list at any time (its file is kept).
 */
export function ScriptsSection() {
  const { t } = useTranslation();
  const project = useProject();
  const { moduleId } = useParams();
  const read = useReadScript();
  const remove = useRemoveScript();
  const openScript = useCodeWorkspace((state) => state.openScript);
  const active = useCodeWorkspace((state) => state.active);
  const closeScript = useCodeWorkspace((state) => state.closeScript);
  const scripts = (project.data?.manifest.scripts ?? []).filter((entry) => entry.id);
  const canOpen = moduleId === CODE_MODULE_ID;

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
            const current = canOpen && active === scriptTab(script.id!);
            return (
              <li key={script.id} className={`${styles.item} ${current ? styles.active : ""}`}>
                <button
                  type="button"
                  className={styles.itemButton}
                  aria-label={t("code.openScript", { name: `${name}${extension}` })} // with the text it shows
                  aria-current={current ? "true" : undefined}
                  title={canOpen ? script.path : t("code.openInCodeModule")}
                  disabled={!canOpen}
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
                  onClick={() => void remove.mutateAsync(script.id!).then(() => closeScript(script.id!), () => undefined)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {scripts.length > 0 && !canOpen && <p className={panel.empty}>{t("code.openInCodeModule")}</p>}
      {(read.isError || remove.isError) && (
        <p role="alert" className={styles.warning}>
          {errorText(t, read.error ?? remove.error)}
        </p>
      )}
    </section>
  );
}
