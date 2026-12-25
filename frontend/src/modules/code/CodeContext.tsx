import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { useActiveDataset } from "../../api/datasets";
import { useProject } from "../../api/projects";
import { useWorkflow } from "../../api/workflows";
import { useCodeTarget } from "../../code/useCode";
import panel from "../../shell/SidePanel.module.css";
import styles from "./CodeModule.module.css";
import { useWorkflowChoice } from "./WorkflowSource";

/** The files that the sources of a workflow read. */
function WorkflowFiles({ id }: { id: string }) {
  const { t } = useTranslation();
  const project = useProject().data;
  const workflow = useWorkflow(project?.path ?? "", id).data;
  const { datasets = [], sources = {} } = project?.manifest ?? {};
  const names = new Set(workflow?.document.definition.nodes.filter((node) => node.kind === "source")
    .map((node) => String(node.config.source ?? "")).filter(Boolean));
  return (
    <section className={panel.section} aria-labelledby="code-source">
      <h2 id="code-source" className={panel.heading}>{t("modules.code.sourcesTitle")}</h2>
      {workflow && !names.size && <p className={panel.empty}>{t("modules.code.noSources")}</p>}
      <dl className={styles.source}>
        {[...names].map((name) => {
          const file = sources[datasets.find((dataset) => dataset.name === name)?.source ?? ""]?.path;
          return (
            <Fragment key={name}>
              <dt>{name}</dt>
              <dd title={file}>{file ?? t("modules.code.noSource")}</dd>
            </Fragment>
          );
        })}
      </dl>
    </section>
  );
}

/** Context section of the side panel: what the code shown reads. */
export function CodeContext() {
  const workflow = useWorkflowChoice()?.entry.id;
  return workflow === undefined ? <DatasetFile /> : <WorkflowFiles id={workflow} />;
}

/** The file the generated code reads and how it is read (with a pipeline as
 *  source: the file of the dataset it is applied to). */
function DatasetFile() {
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
