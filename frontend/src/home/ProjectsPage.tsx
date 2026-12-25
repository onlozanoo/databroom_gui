import { ArrowRight, FolderOpen, PackageOpen, Plus, Share, Trash2, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useProject, useRecentProjects, useRecoverable, useRemoveRecent } from "../api/projects";
import { errorText } from "../i18n/errors";
import { useProjectActions, useProjectDialogs } from "../projects/actions";
import buttons from "../ui/buttons.module.css";
import forms from "../ui/forms.module.css";
import styles from "./Home.module.css";
import { RecoverySection } from "./RecoverySection";

export function ProjectsPage() {
  const { t, i18n } = useTranslation();
  const project = useProject();
  const recent = useRecentProjects();
  const recoverable = useRecoverable();
  const removeRecent = useRemoveRecent();
  const actions = useProjectActions();
  const error = useProjectDialogs((state) => state.error);
  const dialog = useProjectDialogs((state) => state.dialog);
  const dateFormat = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const current = project.data;
  // with nothing open, the last project can be continued where it was left (its unsaved changes are offered above)
  const last = project.isSuccess && !current && recoverable.isSuccess ? recent.data?.[0] : undefined;
  const lastProject = last?.available && !recoverable.data?.some((item) => item.path === last.path) ? last : null;

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{t("home.projects")}</h1>

      <div className={styles.actions}>
        <button type="button" className={`${buttons.primary} ${buttons.large}`} onClick={actions.newProject}>
          <Plus size={16} aria-hidden="true" />
          {t("home.newProject")}
        </button>
        <button type="button" className={`${buttons.button} ${buttons.large}`} onClick={actions.openProject}>
          <FolderOpen size={16} aria-hidden="true" />
          {t("home.open")}
        </button>
        <button
          type="button"
          className={`${buttons.button} ${buttons.large}`}
          onClick={actions.quickSession}
          title={t("home.quickSessionHint")}
        >
          <Zap size={16} aria-hidden="true" />
          {t("home.quickSession")}
        </button>
        <button
          type="button"
          className={`${buttons.button} ${buttons.large}`}
          onClick={actions.importProject}
          title={t("home.importProjectHint")}
        >
          <PackageOpen size={16} aria-hidden="true" />
          {t("home.importProject")}
        </button>
      </div>

      {error != null && dialog === null && (
        <p role="alert" className={forms.error}>
          {errorText(t, error)}
        </p>
      )}

      <RecoverySection items={recoverable.data ?? []} />

      {lastProject && (
        <section className={styles.current} aria-label={t("home.lastProject")}>
          <div className={styles.currentText}>
            <span className={styles.label}>{t("home.lastProject")}</span>
            <span className={styles.currentName}>{lastProject.name}</span>
            <span className={forms.path}>{lastProject.path}</span>
          </div>
          <button type="button" className={buttons.primary} onClick={() => actions.openRecent(lastProject.path)}>
            {t("home.continue")}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </section>
      )}

      {current && (
        <section className={styles.current} aria-label={t("home.openProject")}>
          <div className={styles.currentText}>
            <span className={styles.label}>{t("home.openProject")}</span>
            <span className={styles.currentName}>
              {current.temporary ? t("topbar.quickSession") : current.summary.name}
              {current.dirty && <span className={styles.unsaved}> · {t("topbar.unsaved")}</span>}
            </span>
            {!current.temporary && <span className={forms.path}>{current.path}</span>}
          </div>
          <div className={forms.row}>
            <button type="button" className={buttons.button} title={t("home.exportProjectHint")} onClick={actions.exportProject}>
              <Share size={16} aria-hidden="true" />
              {t("home.exportProject")}
            </button>
            <button type="button" className={buttons.primary} onClick={() => actions.enter(current)}>
              {t("home.continue")}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      <section aria-labelledby="recent-heading">
        <h2 id="recent-heading" className={styles.sectionTitle}>
          {t("home.recent")}
        </h2>
        {recent.data && recent.data.length === 0 && <p className={styles.muted}>{t("home.noRecent")}</p>}
        {recent.data && recent.data.length > 0 && (
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("home.columnName")}</th>
                <th scope="col" className={styles.numeric}>
                  {t("home.columnDatasets")}
                </th>
                <th scope="col">{t("home.columnLastOpened")}</th>
                <th scope="col">
                  <span className="visually-hidden">{t("home.columnActions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {recent.data.map((item) => (
                <tr key={item.path}>
                  <td>
                    <button
                      type="button"
                      className={styles.projectLink}
                      disabled={!item.available}
                      onClick={() => actions.openRecent(item.path)}
                    >
                      {item.name}
                    </button>
                    <span className={`${forms.path} ${styles.recentPath}`}>{item.path}</span>
                    {!item.available && <span className={styles.badge}>{t("home.unavailable")}</span>}
                  </td>
                  <td className={styles.numeric}>{item.datasets}</td>
                  <td>{dateFormat.format(new Date(item.last_opened))}</td>
                  <td className={styles.rowActions}>
                    <button
                      type="button"
                      className={buttons.icon}
                      aria-label={t("home.removeRecent", { name: item.name })}
                      title={t("home.removeRecent", { name: item.name })}
                      onClick={() => removeRecent.mutate(item.path)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
