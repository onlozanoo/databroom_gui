/**
 * The code of the workflow beside its results: that of the selected step alone, of a part with all it needs, or the
 * whole script. It is only read here; the Code module opens it to be edited.
 */
import { SquareArrowOutUpRight } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Operation } from "../../api/types";
import { useWorkflowCode, WHOLE, type CodePart, type CodeSource, type OrderPreference } from "../../api/workflowCode";
import { titlesOf } from "../../code/nodeTitle";
import { CODE_MODULE_ID, useCodeWorkspace } from "../../code/store";
import { WorkflowCodeView, type CodeStep } from "../../code/WorkflowCodeView";
import codeStyles from "../../code/WorkflowCode.module.css";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";

/** What is seen of the code: ``step``, only the lines of the selected one. */
type Shown = "step" | "until" | "selection" | "branch" | "all";

export interface CodeAsked {
  /** The whole workflow, also when the inside of a loop is on screen. */
  source: CodeSource;
  name: string;
  /** The loop whose inside is on screen. */
  loop: string | null;
  /** The steps selected there. */
  selected: string[];
  operations: Operation[];
  /** The whole workflow can be written. */
  whole: boolean;
  onOrder: (preference: OrderPreference) => void;
}

/** What can be asked for, the first one being what is shown until another is chosen. */
function choicesFor(loop: string | null, selected: string[]): Shown[] {
  if (loop !== null) return selected.length === 1 ? ["step", "until", "all"] : ["until", "all"];
  if (selected.length === 1) return ["step", "until", "branch", "all"];
  return selected.length ? ["selection", "all"] : ["all"];
}

export function CodeResults({ source, name, loop, selected, operations, whole, onOrder }: CodeAsked) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const language = useCodeWorkspace((state) => state.language);
  const showWorkflow = useCodeWorkspace((state) => state.showWorkflow);
  const [picked, setPicked] = useState<Shown | null>(null);
  const titles = useMemo(() => titlesOf(t, source.document, operations), [t, source.document, operations]);

  const choices = choicesFor(loop, selected);
  const shown = picked !== null && choices.includes(picked) ? picked : choices[0];
  // a step inside a loop is only written with its loop
  const targets = loop === null ? selected : [loop];
  const part = useMemo((): CodePart => {
    // the lines of a step are those it has in the whole script, when there is one: the names in it are the same
    if (shown === "all" || (shown === "step" && whole)) return WHOLE;
    return { scope: shown === "step" ? "until" : shown, targets };
  }, [shown, whole, targets.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const query = useWorkflowCode(source, part, language);
  const step: CodeStep | null = selected.length === 1 ? { node: selected[0], inside: loop } : loop !== null ? { node: loop, inside: null } : null;
  const title = selected.length === 1 ? titles(selected[0], loop) : "";
  const target = targets.length === 1 ? titles(targets[0]) : "";
  const text = (item: Shown) => t(`flowCode.shown_${item}`, { name: item === "step" ? title : target, total: selected.length });
  /** What the Code module opens: a step alone goes with what it needs. */
  const toEdit: CodePart = shown === "step" ? { scope: "until", targets } : part;
  return (
    <WorkflowCodeView
      source={source}
      query={query}
      part={part}
      name={shown === "all" || (shown === "step" && !selected.length) || targets.length > 1 ? name : target}
      titles={titles}
      step={step}
      only={shown === "step"}
      onOrder={onOrder}
      picker={(
        <select
          className={`${forms.input} ${codeStyles.picker}`}
          aria-label={t("flowCode.shown")}
          value={shown}
          onChange={(event) => setPicked(event.target.value as Shown)}
        >
          {choices.map((item) => <option key={item} value={item}>{text(item)}</option>)}
        </select>
      )}
      actions={(
        <button
          type="button"
          className={buttons.button}
          title={t("flowCode.openHint")}
          onClick={() => {
            showWorkflow({ id: source.id, part: toEdit });
            void navigate(`/m/${CODE_MODULE_ID}`);
          }}
        >
          <SquareArrowOutUpRight size={14} aria-hidden="true" />
          {t("flowCode.open")}
        </button>
      )}
    />
  );
}
