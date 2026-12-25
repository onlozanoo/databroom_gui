/** Parameters: values of a fixed type that the workflows use by name, of a workflow, a project or this computer. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, sendJson } from "./client";
import { linksKey, useProjectMutation, workflowsKey } from "./projects";
import type { ProjectState } from "./types";

export const PARAMETER_TYPES = ["float", "integer", "string", "bool", "date"] as const;
export type ParameterType = (typeof PARAMETER_TYPES)[number];
/** What a parameter holds; a date is its text, ``2026-12-31``. */
export type Scalar = string | number | boolean | null;

/** A parameter as Core reads it. Without ``default`` it takes its value from the project, the computer or the run. */
export interface Parameter {
  id: string;
  type: ParameterType;
  default?: Scalar;
  description?: string;
  nullable?: boolean;
  required?: boolean;
  min?: number | string;
  max?: number | string;
  choices?: Scalar[];
  /** A run cannot change it. */
  locked?: boolean;
  [key: string]: unknown;
}

export type ParameterLevel = "run" | "workflow" | "project" | "global";

/** What a parameter was worth in a run and where that came from; null: nowhere, and then it is null. */
export interface UsedParameter {
  id: string;
  type: ParameterType;
  value: Scalar;
  level: ParameterLevel | null;
}

/** What a parameter of a workflow is worth now, or why it cannot be used. */
export interface ParameterValue extends UsedParameter {
  code: string | null;
  message: string | null;
}

export const MISSING_PARAMETER = "workflow_missing_parameter";

/** Where a value of a node comes from, when it is not written in it. */
export type Binding =
  | { value: Scalar; type?: ParameterType }
  | { parameter: string }
  /** A node that takes one value out of a table, or what a loop gathers: ``port`` says which of its collections. */
  | { node: string; port?: string }
  /** Of parameters. */
  | { expression: string }
  /** Of the table that reaches the node; only for those that decide or check. */
  | { measure: string; column?: string; type: ParameterType };

const computerKey = ["computer-parameters"] as const;

/** Those of this computer, for every project. */
export const useComputerParameters = () =>
  useQuery({ queryKey: computerKey, queryFn: async () => (await getJson<{ parameters: Parameter[] }>("/settings/parameters")).parameters });

export function useSetComputerParameters() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (parameters: Parameter[]) =>
      (await sendJson<{ parameters: Parameter[] }>("PUT", "/settings/parameters", { parameters })).parameters,
    onSuccess: (kept) => {
      client.setQueryData(computerKey, kept);
      void client.invalidateQueries({ queryKey: linksKey });
      return client.invalidateQueries({ queryKey: workflowsKey }); // what they are worth, and which results are old
    },
  });
}

export function useSetProjectParameters() {
  const client = useQueryClient();
  return useProjectMutation(async (parameters: Parameter[]) => {
    const state = await sendJson<ProjectState>("PATCH", "/project", { parameters });
    void client.invalidateQueries({ queryKey: linksKey });
    return state;
  });
}
