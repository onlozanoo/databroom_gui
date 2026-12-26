/** The engine of a node, of the workflow and of the project: each takes the one of the next unless it sets its own. */
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { useSetProjectEngine } from "../../api/projects";
import type { EngineChoice } from "../../api/types";
import type { NodeEngine, NodeInputs, WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import { Dialog } from "../../ui/Dialog";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { HelpLink } from "../../wiki/HelpLink";
import { ENGINES, useWorkspaceDialogs } from "../../workspace/store";
import styles from "./PipelineBuilder.module.css";

type Setting = EngineChoice | "inherit";

const INHERIT = "inherit";
const asSetting = (value: unknown): Setting => (ENGINES.includes(value as EngineChoice) ? value as EngineChoice : INHERIT);

/** The engine a workflow works in when its nodes set none, and the settings of each level. */
export function useEngineLevels(document: WorkflowDocument | null, projectEngine: unknown) {
  const general = useWorkspaceDialogs((state) => state.defaultEngine);
  const workflow = asSetting(document?.execution?.engine);
  const project = asSetting(projectEngine);
  const inherited: EngineChoice = project === INHERIT ? general : project;
  return { general, project, workflow, inherited, current: workflow === INHERIT ? inherited : workflow };
}

export function withEngine<T extends { engine?: unknown }>(settings: T, engine: Setting): T {
  const { engine: _, ...rest } = settings;
  return (engine === INHERIT ? rest : { ...rest, engine }) as T;
}

function EngineSelect({ label, value, inherit, onChange, disabled }: {
  label: string; value: Setting; inherit: string; onChange: (engine: Setting) => void; disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <label className={forms.field}>
      <span className={forms.label}>{label}</span>
      <select
        className={forms.input}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as Setting)}
      >
        <option value={INHERIT}>{inherit}</option>
        {ENGINES.map((engine) => <option key={engine} value={engine}>{t(`engine.${engine}`)}</option>)}
      </select>
    </label>
  );
}

export function EngineDialog({ levels, onWorkflow, onClose }: {
  levels: ReturnType<typeof useEngineLevels>; onWorkflow: (engine: Setting) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const setProject = useSetProjectEngine();
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipeline.engineTitle")}
      help={<HelpLink topic="dialog.engine" about={t("pipeline.engineTitle")} apart />}
      footer={<button type="button" className={buttons.primary} onClick={onClose}>{t("common.close")}</button>}
    >
      <p className={forms.hint}>{t("pipeline.engineIntro")}</p>
      <EngineSelect
        label={t("pipeline.engineOfWorkflow")}
        value={levels.workflow}
        inherit={t("pipeline.engineFrom_project", { engine: t(`engine.${levels.inherited}`) })}
        onChange={onWorkflow}
      />
      <EngineSelect
        label={t("pipeline.engineOfProject")}
        value={levels.project}
        inherit={t("pipeline.engineFrom_general", { engine: t(`engine.${levels.general}`) })}
        disabled={setProject.isPending}
        onChange={(engine) => setProject.mutate({ engine })}
      />
      <p className={forms.hint}>{t("pipeline.engineProjectHint")}</p>
      <p className={forms.hint}>{t("pipeline.engineAutoHint")}</p>
      {setProject.error ? <p role="alert" className={forms.error}>{errorText(t, setProject.error)}</p> : null}
    </Dialog>
  );
}

/** What the engine of a node means for the data that reaches it. */
function conversions(t: TFunction, reaching: NodeInputs | undefined, titleOf: (id: string) => string): string | null {
  const works = reaching?.engine;
  if (!works) return null;
  const converted = reaching.inputs.filter((input) => input.engine && input.engine !== works);
  if (!converted.length) return null;
  const names = [...new Set(converted.map((input) => titleOf(input.node)))].join(", ");
  return t("pipeline.engineConverts", { names, from: t(`engine.${converted[0].engine}`), to: t(`engine.${works}`) });
}

export function NodeEngineField({ node, set, reaching, titleOf, onChange }: {
  node: WorkflowNode;
  /** The engine set for it, and where. */
  set: NodeEngine | undefined;
  reaching: NodeInputs | undefined;
  titleOf: (id: string) => string;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const general = useWorkspaceDialogs((state) => state.defaultEngine);
  const own = asSetting(node.config.engine);
  const inherit = own === INHERIT && set && set.level !== "node"
    ? t(`pipeline.engineFrom_${set.level}`, { engine: t(`engine.${set.level === "general" ? general : set.engine}`) })
    : t("pipeline.engineInherit");
  const warning = conversions(t, reaching, titleOf);
  return (
    <>
      <EngineSelect
        label={t("settings.engineShort")}
        value={own}
        inherit={inherit}
        onChange={(engine) => onChange(withEngine(node.config, engine))}
      />
      {reaching?.engine && <p className={forms.hint}>{t("pipeline.engineWorks", { engine: t(`engine.${reaching.engine}`) })}</p>}
      {warning && <p className={styles.warning}>{warning}</p>}
    </>
  );
}
