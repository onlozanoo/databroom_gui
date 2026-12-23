/** What a subpipeline does: its steps, in order, and the data it carries. It has its own copy of both. */
import { useTranslation } from "react-i18next";

import { MACRO, OWN_FUNCTION } from "../../api/custom";
import type { Operation } from "../../api/types";
import type { WorkflowNode } from "../../api/workflows";
import { stepValues } from "../../operations/own";
import forms from "../../ui/forms.module.css";
import { pipelineOf, type PipelineStep } from "./nodeForm";
import styles from "./PipelineBuilder.module.css";

/** The words for a step: the operation's title, or the name of the user's operation it runs. */
function stepTitle(step: PipelineStep, operations: Operation[]): string {
  const kwargs = step.kwargs ?? {};
  if (step.function === OWN_FUNCTION) return String(kwargs.name ?? step.function);
  if (step.function === MACRO) {
    const macro = kwargs.definition as { title?: string; name?: string } | undefined;
    return macro?.title || macro?.name || step.function;
  }
  return operations.find((operation) => operation.name === step.function)?.title ?? step.function;
}

export function StepList({ node, operations }: { node: WorkflowNode; operations: Operation[] }) {
  const { t } = useTranslation();
  const { steps, kept } = pipelineOf(node);
  return (
    <div className={forms.field}>
      <span className={forms.label}>{t("pipeline.steps")}</span>
      <p className={forms.hint}>{t("pipeline.stepsHint")}</p>
      <ol className={styles.steps}>
        {steps.map((step, index) => (
          <li key={index}>
            {stepTitle(step, operations)}
            {step.comment && <p className={forms.hint}>{step.comment}</p>}
            <dl className={styles.parameters}>
              {Object.entries(stepValues({ function: step.function, kwargs: step.kwargs ?? {} })).map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ol>
      {kept.length > 0 && <p className={forms.hint}>{t("pipeline.keptData", { names: kept.join(", ") })}</p>}
    </div>
  );
}
