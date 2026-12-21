import { useTranslation } from "react-i18next";

import { useActiveDataset } from "../../api/datasets";
import { useProject } from "../../api/projects";
import { useCodeTarget } from "../../code/useCode";
import panel from "../../shell/SidePanel.module.css";
import styles from "./CodeModule.module.css";

/** Context section of the side panel: the file the generated code reads and how it is read (with a pipeline as
 *  source: the file of the dataset it is applied to). */
export function CodeContext() {
  const { t } = useTranslation();
  const project = useProject();
  const dataset = useCodeTarget(useActiveDataset())?.dataset;
  const source = dataset?.source ? project.data?.manifest.sources[dataset.source] : undefined;
  const options = Object.entries(source?.read_options ?? {}).filter(([, value]) => value !== null && value !== "");
  const fallback = dataset ? project.data?.fallbacks?.[dataset.id] : undefined;
  return (
    <section className={panel.section} aria-labelledby="code-source">
      <h2 id="code-source" className={panel.heading}>
        {t("modules.code.sourceTitle")}
      </h2>
      {!source ? (
        <p className={panel.empty}>{t("modules.code.noSource")}</p>
      ) : (
        <dl className={styles.source}>
          <dt>{t("modules.code.file")}</dt>
          <dd title={source.path}>{source.path}</dd>
          {source.converted_from && (
            <>
              <dt>{t("modules.code.convertedFrom")}</dt>
              <dd title={source.converted_from}>{source.converted_from}</dd>
            </>
          )}
          {source.file_type && (
            <>
              <dt>{t("modules.code.fileType")}</dt>
              <dd>{source.file_type}</dd>
            </>
          )}
          <dt>{t("settings.engineShort")}</dt>
          <dd>{t(`engine.${dataset?.engine ?? "auto"}`)}</dd>
          <dt>{t("modules.code.readOptions")}</dt>
          <dd>{options.length ? options.map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(", ") : t("modules.code.defaults")}</dd>
          {fallback && (
            <>
              <dt>{t("fallback.codeTitle")}</dt>
              <dd>{t("fallback.code", { reason: fallback.reason })}</dd>
            </>
          )}
        </dl>
      )}
    </section>
  );
}
