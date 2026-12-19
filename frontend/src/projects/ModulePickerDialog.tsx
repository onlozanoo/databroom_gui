import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useProject } from "../api/projects";
import { MODULES } from "../modules/registry";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import { lastModuleId } from "./actions";
import styles from "./ModulePickerDialog.module.css";

/**
 * Shown when a project is opened, created or continued: the user chooses the module to work in. The module
 * last used with the project is preselected; arrow keys move between modules, Enter or a double click opens
 * one. Closing it stays on Home with the project loaded.
 */
export function ModulePickerDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const project = useProject();
  const [chosen, setChosen] = useState(() => lastModuleId(project.data));
  const name = project.data ? (project.data.temporary ? t("topbar.quickSession") : project.data.summary.name) : "";

  const open = (moduleId: string) => {
    onClose();
    navigate(`/m/${moduleId}`);
  };

  return (
    <Dialog
      open
      width={560}
      onOpenChange={(open) => !open && onClose()}
      title={t("modulePicker.title")}
      description={t("modulePicker.intro", { project: name })}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("modulePicker.stay")}
          </button>
          <button type="submit" form="module-picker" className={buttons.primary}>
            {t("modulePicker.open")}
          </button>
        </>
      }
    >
      <form
        id="module-picker"
        onSubmit={(event) => {
          event.preventDefault();
          open(chosen);
        }}
      >
        <fieldset className={styles.list}>
          <legend className="visually-hidden">{t("modulePicker.title")}</legend>
          {MODULES.map((module) => (
            <label
              key={module.id}
              className={chosen === module.id ? `${styles.card} ${styles.chosen}` : styles.card}
              onDoubleClick={() => open(module.id)}
            >
              <input
                type="radio"
                name="module"
                value={module.id}
                className={styles.radio}
                checked={chosen === module.id}
                onChange={() => setChosen(module.id)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  open(module.id);
                }}
              />
              <module.icon size={20} aria-hidden="true" className={styles.icon} />
              <span className={styles.text}>
                <span className={styles.name}>{t(module.titleKey)}</span>
                <span className={styles.description}>{t(module.descriptionKey)}</span>
              </span>
              {module.id === lastModuleId(project.data) && <span className={styles.badge}>{t("modulePicker.last")}</span>}
            </label>
          ))}
        </fieldset>
      </form>
    </Dialog>
  );
}
