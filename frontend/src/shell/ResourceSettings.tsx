/** Memory, disk and branches at once: the general limits of the workflows, and what the open project keeps. */
import { useTranslation } from "react-i18next";

import { useProject } from "../api/projects";
import { MAX_MB, MAX_PARALLEL, useCacheUsage, useEmptyCache, useResources, useSetResources, type Resources } from "../api/resources";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { formatSize } from "../ui/format";
import forms from "../ui/forms.module.css";
import { numberWithin } from "../ui/numbers";
import { TextField } from "../ui/TextField";
import styles from "./PreferencesControls.module.css";

const LIMITS = [
  { key: "memory_mb", min: 0, max: MAX_MB },
  { key: "disk_mb", min: 0, max: MAX_MB },
  { key: "parallel", min: 1, max: MAX_PARALLEL },
] as const;

export function ResourceSettings() {
  const { t, i18n } = useTranslation();
  const project = useProject().data;
  const limits = useResources();
  const save = useSetResources();
  const usage = useCacheUsage(project);
  const empty = useEmptyCache();
  const error = limits.error ?? save.error ?? empty.error;
  const change = (key: keyof Resources, value: string) => save.mutate({ ...limits.data!, [key]: Number(value) });
  const kept = project ? usage.data : undefined;
  return (
    <fieldset className={styles.group}>
      <legend className={styles.legend}>{t("resources.title")}</legend>
      <p className={styles.hint}>{t("resources.intro")}</p>
      {limits.data && LIMITS.map(({ key, min, max }) => (
        <div key={key} className={styles.limit}>
          <TextField
            label={t(`resources.${key}`)}
            value={String(limits.data[key])}
            number={{ min, max }}
            tidy={numberWithin(min, max, String(limits.data[key]))}
            onCommit={(value) => change(key, value)}
          />
          <p className={styles.hint}>{t(`resources.${key}_hint`)}</p>
        </div>
      ))}
      {kept && (
        <div className={styles.usage}>
          <p role="status">
            {t("resources.usage", {
              count: kept.disk.results, memory: formatSize(kept.memory_bytes, i18n.language),
              disk: formatSize(kept.disk.bytes, i18n.language),
            })}
          </p>
          <button
            type="button"
            className={buttons.button}
            disabled={empty.isPending || (!kept.memory_bytes && !kept.disk.bytes)}
            onClick={() => empty.mutate()}
          >
            {t("resources.empty")}
          </button>
        </div>
      )}
      {error && <p role="alert" className={forms.error}>{errorText(t, error)}</p>}
    </fieldset>
  );
}
