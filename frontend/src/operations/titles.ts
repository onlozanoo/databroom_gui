import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { MACRO, OWN_FUNCTION, useOwnOperations } from "../api/custom";
import { useOperations } from "../api/queries";
import type { MacroDefinition } from "../api/types";

/** What a title needs of a step (a recorded one, or one of a pipeline). */
export interface TitledStep {
  id?: string;
  function: string;
  kwargs?: Record<string, unknown>;
}

/** The title of a step: its operation's, or the one the user gave to the function or the macro it runs. */
export function useStepTitle(): (step: TitledStep) => string {
  const { i18n } = useTranslation();
  const operations = useOperations(i18n.language).data;
  const own = useOwnOperations().data;
  return useCallback(
    (step) => {
      if (step.function === OWN_FUNCTION) {
        return (step.id && own?.steps[step.id]?.title) || String(step.kwargs?.name ?? step.function);
      }
      if (step.function === MACRO) {
        const macro = step.kwargs?.definition as Partial<MacroDefinition> | undefined;
        return (step.id && own?.steps[step.id]?.title) || macro?.title || macro?.name || String(step.kwargs?.name ?? step.function);
      }
      return operations?.find((item) => item.name === step.function)?.title ?? step.function;
    },
    [operations, own],
  );
}
