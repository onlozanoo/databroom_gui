/**
 * The parameters of a node as the fields of its operation: which they are, which columns they offer and what a change
 * in them means for the node. Pure functions; the rules of a field are those of ``operations/form``.
 */
import type { Operation, OperationParam } from "../../api/types";
import type { NodeInputs, WorkflowCatalog, WorkflowNode } from "../../api/workflows";
import {
  buildKwargs, SUPPORTED_KINDS, valuesFromKwargs, type FieldError, type FormValues,
} from "../../operations/form";

export type Parameters = Record<string, unknown>;

/** What a change of the fields does to the parameters of a node. */
export interface ConfigChange {
  set: Parameters;
  unset: string[];
}

/** Kinds that fit in a node; the others are chosen in the panel or the dialog. */
const QUICK = new Set(["str", "condition", "expression", "new_column", "int", "float", "bool", "choice", "column"]);
const QUICK_FIELDS = 2;

export const parametersOf = (node: WorkflowNode): Parameters => (node.config.kwargs ?? {}) as Parameters;

/**
 * The operation of a node with only the parameters its node is configured with (datasets come from connections and the
 * result is its port), or null when this version has no form for it.
 */
export function nodeOperation(node: WorkflowNode, catalog: WorkflowCatalog, operations: Operation[]): Operation | null {
  const name = node.config.operation;
  const entry = catalog.nodes.find((item) => item.kind === node.kind)?.operations?.find((item) => item.name === name);
  const operation = operations.find((item) => item.name === name);
  // parameters given by position have no field of their own
  if (!entry || !operation || (Array.isArray(node.config.args) && node.config.args.length > 0)) return null;
  const params = operation.params.filter((param) => entry.params.includes(param.name));
  return params.every((param) => SUPPORTED_KINDS.has(param.kind)) ? { ...operation, params } : null;
}

export const quickParams = (operation: Operation): OperationParam[] => operation.params
  .filter((param) => QUICK.has(param.kind))
  .sort((one, other) => Number(other.required) - Number(one.required))
  .slice(0, QUICK_FIELDS);

/** The columns named by a parameter: one, or a list. */
const named = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === "string" && item !== "");

/**
 * The columns a parameter is chosen from: those of the input it speaks of, and those it already names, so none is lost
 * by a change of another.
 */
export function offeredColumns(param: OperationParam, inputs: NodeInputs["inputs"], parameters: Parameters): string[] {
  const port = (name: string) => inputs.filter((input) => input.port === name);
  let from = inputs;
  if (param.name.startsWith("left_")) from = port("left");
  else if (param.name.startsWith("right_")) from = port("right");
  else if (port("input").length) from = port("input");
  const columns = from.flatMap((input) => input.columns?.map((column) => column.name) ?? []);
  const chosen = param.kind === "column" || param.kind === "columns" ? named(parameters[param.name]) : [];
  return [...new Set([...columns, ...chosen])];
}

/** The fields of a node, filled with its parameters. */
export function nodeValues(operation: Operation, parameters: Parameters): FormValues {
  return valuesFromKwargs(operation, parameters, (param) => offeredColumns(param, [], parameters));
}

/** What the fields ``names`` say, or their errors. An emptied field takes its parameter out, a required one too: the
 *  node then says it is missing. */
export function fieldChange(
  operation: Operation, values: FormValues, names: string[],
): { change: ConfigChange | null; errors: Record<string, FieldError> } {
  const change: ConfigChange = { set: {}, unset: [] };
  const errors: Record<string, FieldError> = {};
  for (const param of operation.params.filter((item) => names.includes(item.name))) {
    const built = buildKwargs({ params: [param] }, values);
    const error = built.errors[param.name];
    if (error && error.code !== "required") errors[param.name] = error;
    else if (built.kwargs && param.name in built.kwargs) change.set[param.name] = built.kwargs[param.name];
    else change.unset.push(param.name);
  }
  return { change: Object.keys(errors).length ? null : change, errors };
}

export function applyChange(parameters: Parameters, { set, unset }: ConfigChange): Parameters {
  return Object.fromEntries(Object.entries({ ...parameters, ...set }).filter(([name]) => !unset.includes(name)));
}
