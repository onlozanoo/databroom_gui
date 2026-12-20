import { MACRO, OWN_FUNCTION } from "../api/custom";
import type { MacroStep, Operation, OwnFunction, OwnMacro, OwnOperation, Step } from "../api/types";
import { buildKwargs, type FormValues } from "./form";

/** An operation of the user, as its form needs it. */
export type OwnDefinition = OwnFunction | OwnMacro;

/** A function or a macro of the user whose form is open. */
export interface OwnVersion {
  definition: OwnDefinition;
  /** The step keeps this exact version; otherwise it takes the one the project has when it is applied. */
  pinned: boolean;
}

/** The operation as its form needs it; null when its file cannot be used. */
export function definitionOf(item: OwnOperation): OwnDefinition | null {
  return item.error || !item.params || !(item.source || item.definition) ? null : (item as OwnDefinition);
}

/** The macro, when that is what the form is about. */
export function macroOf(own: OwnVersion | undefined): OwnMacro | null {
  return own && "definition" in own.definition ? own.definition : null;
}

/** The call a step records: the operation's own, or the function or macro of the user with the values of its fields. */
export function stepCall(operation: string, own: OwnVersion | undefined, values: Record<string, unknown>) {
  if (!own) return { function: operation, kwargs: values };
  const { name } = own.definition;
  if ("definition" in own.definition) {
    const { definition } = own.definition;
    return { function: MACRO, kwargs: { ...(own.pinned ? { definition } : { name }), params: values } };
  }
  const { source } = own.definition;
  return { function: OWN_FUNCTION, kwargs: { name, ...(own.pinned ? { source } : {}), params: values } };
}

/** The values of the form's fields in a recorded step. */
export function stepValues(step: Pick<Step, "function" | "kwargs">): Record<string, unknown> {
  const kwargs = step.kwargs ?? {};
  const own = step.function === OWN_FUNCTION || step.function === MACRO;
  return own ? ((kwargs.params ?? {}) as Record<string, unknown>) : kwargs;
}

/** The columns the steps of a macro used when it was made, for the fields that ask for one: only when the table has
 *  all of them. */
export function suggestedValues(macro: OwnMacro, columns: string[]): Record<string, unknown> {
  const asked = macro.params.filter((param) => {
    const used = [macro.example?.[param.name]].flat();
    return ["column", "columns"].includes(param.kind) && used.every((name) => typeof name === "string" && columns.includes(name));
  });
  return Object.fromEntries(asked.map((param) => [param.name, macro.example![param.name]]));
}

/** The steps of a macro with the values its form has now; a field that has none yet, or a wrong one, gives its name. */
export function macroSteps(macro: OwnMacro, values: FormValues): MacroStep[] {
  const given: Record<string, unknown> = {};
  for (const param of macro.params) Object.assign(given, buildKwargs({ params: [param] }, values).kwargs);
  const steps = macro.steps.map((step) => ({ ...step, kwargs: { ...step.kwargs } }));
  for (const { name, label, targets, ...field } of macro.definition.fields) {
    const value = given[name] ?? field.default;
    for (const { step, param } of targets) {
      if (value !== undefined && value !== null) steps[step].kwargs[param] = value;
      else if ("default" in field) delete steps[step].kwargs[param]; // left empty: the step does without it
      else steps[step].kwargs[param] = `[${label}]`;
    }
  }
  return steps;
}

/** What each field of a macro does, in the language of the app: the help of the parameter it gives a value to. */
export function macroHelp(macro: OwnMacro, operations: Operation[]): Record<string, string> {
  return Object.fromEntries(macro.definition.fields.map(({ name, targets: [target] }) => {
    const operation = operations.find((item) => item.name === macro.steps[target.step].function);
    return [name, operation?.params.find((param) => param.name === target.param)?.help ?? ""];
  }));
}
