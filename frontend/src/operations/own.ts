import { OWN_FUNCTION } from "../api/custom";
import type { OwnFunction, OwnOperation, Step } from "../api/types";

/** A function of the user whose form is open. */
export interface OwnVersion {
  definition: OwnFunction;
  /** The step keeps this exact code; otherwise it takes the one the project has when it is applied. */
  pinned: boolean;
}

/** The operation as its form needs it; null when its file cannot be used. */
export function definitionOf(item: OwnOperation): OwnFunction | null {
  return item.error || !item.source || !item.params ? null : (item as OwnFunction);
}

/** The call a step records: the operation's own, or the function of the user with the values of its fields. */
export function stepCall(operation: string, own: OwnVersion | undefined, values: Record<string, unknown>) {
  if (!own) return { function: operation, kwargs: values };
  const { name, source } = own.definition;
  return { function: OWN_FUNCTION, kwargs: { name, ...(own.pinned ? { source } : {}), params: values } };
}

/** The values of the form's fields in a recorded step. */
export function stepValues(step: Pick<Step, "function" | "kwargs">): Record<string, unknown> {
  const kwargs = step.kwargs ?? {};
  return step.function === OWN_FUNCTION ? ((kwargs.params ?? {}) as Record<string, unknown>) : kwargs;
}
