/** The parameters of the workflow, of the project and of this computer, and running with other values. */
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  useComputerParameters, useSetComputerParameters, useSetProjectParameters, type Parameter, type ParameterValue, type Scalar,
} from "../../api/parameters";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { errorText } from "../../i18n/errors";
import { ParameterList } from "../../parameters/ParameterList";
import styles from "../../parameters/Parameters.module.css";
import { readDraft, toDraft, valueText, type Draft, type ValueError } from "../../parameters/values";
import { ValueField } from "../../parameters/ValueField";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { HelpLink } from "../../wiki/HelpLink";
import type { Asked } from "./execution";
import { applyGraphEdit, usesParameter } from "./graphAdapter";
import type { NodeText } from "./nodeText";
import panel from "./PipelineBuilder.module.css";

export function ParametersOfWorkflow({ document, worth, project, describe, attempt, onClose }: {
  document: WorkflowDocument;
  worth: ParameterValue[];
  /** Those of the project. */
  project: Parameter[];
  describe: (node: WorkflowNode) => NodeText;
  /** Keep a change of the workflow; resolves with why it was refused, or null. */
  attempt: (change: (document: WorkflowDocument) => WorkflowDocument) => Promise<string | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const computer = useComputerParameters();
  const setComputer = useSetComputerParameters();
  const setProject = useSetProjectParameters();
  const own = document.definition.parameters ?? [];
  const outside = [
    ...project.map((parameter) => ({ parameter, from: t("parameters.level_project") })),
    ...(computer.data ?? []).filter((item) => !project.some((other) => other.id === item.id))
      .map((parameter) => ({ parameter, from: t("parameters.level_global") })),
  ].filter(({ parameter }) => !own.some((item) => item.id === parameter.id));
  const kept = (save: (items: Parameter[]) => Promise<unknown>) => (items: Parameter[]) =>
    save(items).then(() => null, (error: unknown) => errorText(t, error));

  const about = (parameter: Parameter) => {
    const value = worth.find((item) => item.id === parameter.id);
    const users = document.definition.nodes.filter((node) => usesParameter(node, parameter.id)).map((node) => describe(node).title);
    return (
      <>
        {!value ? null : value.code ? (
          <p className={styles.warning}>{t(value.level ? "parameters.unusable" : "parameters.without", {
            from: value.level && t(`parameters.level_${value.level}`),
          })}</p>
        ) : (
          <p className={styles.about}>
            {valueText(t, value.value)}
            {value.level && value.level !== "workflow" && ` · ${t(`parameters.level_${value.level}`)}`}
          </p>
        )}
        <p className={styles.about}>
          {users.length ? t("parameters.usedBy", { names: [...new Set(users)].join(", ") }) : t("parameters.unused")}
        </p>
      </>
    );
  };
  const section = (level: "workflow" | "project" | "global", list: React.ReactNode) => (
    <section className={panel.explained} aria-label={t(`parameters.title_${level}`)}>
      <h3 className={forms.label}>{t(`parameters.title_${level}`)}</h3>
      <p className={forms.hint}>{t(`parameters.intro_${level}`)}</p>
      {list}
    </section>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("parameters.title")}
      help={<HelpLink topic="dialog.parameters" about={t("parameters.title")} apart />}
      width={640}
      footer={<button type="button" className={buttons.primary} onClick={onClose}>{t("common.close")}</button>}
    >
      {section("workflow", (
        <ParameterList
          of="workflow"
          items={own}
          about={about}
          offered={outside}
          onSave={(parameters) => attempt((doc) => applyGraphEdit(doc, { type: "parameters", parameters }))}
        />
      ))}
      {section("project", <ParameterList of="project" items={project} onSave={kept(setProject.mutateAsync)} />)}
      {section("global", computer.error ? <p role="alert" className={forms.error}>{errorText(t, computer.error)}</p> : (
        <ParameterList of="global" items={computer.data ?? []} onSave={kept(setComputer.mutateAsync)} />
      ))}
    </Dialog>
  );
}

/** Ask for the values of one run. ``last``: those given to the one before, for the parameters without a value. */
export function RunValuesDialog({ parameters, worth, needed, last, asked, onRun, onClose }: {
  parameters: Parameter[];
  worth: ParameterValue[];
  /** The ones a step waits for. */
  needed: string[];
  last: Record<string, Scalar>;
  asked: Asked;
  onRun: (what: Asked) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const known = (id: string) => {
    const found = worth.find((item) => item.id === id);
    return found && !found.code ? found : undefined;
  };
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(parameters.map(({ id }) => {
    const found = known(id);
    return [id, toDraft(found ? found.value : last[id])];
  })));
  const [errors, setErrors] = useState<Record<string, ValueError>>({});
  const run = () => {
    const wrong: Record<string, ValueError> = {};
    const given: Record<string, Scalar> = {};
    for (const parameter of parameters.filter((item) => !item.locked)) {
      const { id } = parameter;
      const read = readDraft(parameter, drafts[id]);
      const now = known(id);
      const untouched = !now && !drafts[id].empty && !drafts[id].text;
      if (untouched && !needed.includes(id)) continue;
      if (untouched) wrong[id] = { code: "required" };
      else if (read.error) wrong[id] = read.error;
      else if (!now || read.value !== now.value) given[id] = read.value;
    }
    setErrors(wrong);
    if (Object.keys(wrong).length) return;
    onClose();
    onRun({ ...asked, parameters: given });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("parameters.runTitle")}
      help={<HelpLink topic="dialog.run-with" about={t("parameters.runTitle")} apart />}
      footer={(
        <>
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={buttons.primary} onClick={run}>{t("parameters.run")}</button>
        </>
      )}
    >
      <form
        className={panel.fields}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          run();
        }}
      >
        <p className={forms.hint}>
          {needed.length ? t("parameters.runLacking", { names: needed.join(", ") }) : t("parameters.runIntro")}
        </p>
        {parameters.map((parameter) => (
          <ValueField
            key={parameter.id}
            label={parameter.id}
            parameter={parameter}
            draft={drafts[parameter.id]}
            disabled={parameter.locked}
            hint={[parameter.description, parameter.locked ? t("parameters.isLocked") : ""].filter(Boolean).join(" · ")}
            error={errors[parameter.id]}
            onChange={(draft) => setDrafts((all) => ({ ...all, [parameter.id]: draft }))}
          />
        ))}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
