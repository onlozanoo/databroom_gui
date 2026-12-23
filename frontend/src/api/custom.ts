import { useIsFetching, useIsMutating, useMutation, useQuery, useQueryClient, type Query } from "@tanstack/react-query";

import { ApiError, getJson, sendJson } from "./client";
import { previewKey, useSettled } from "./datasets";
import { customKey, datasetsKey, projectKey, useProject, useProjectMutation, workflowsKey } from "./projects";
import { withReview } from "./review";
import type {
  DatasetEntry, FunctionRun, FunctionTry, MacroDefinition, MacroDraft, MacroField, MacroStep, OwnFunction, OwnKind, OwnMacro,
  OwnOperations, OwnScope, ProjectState, Step,
} from "./types";

/** The Core operation behind a step that runs a function of the user (``{name, source, params}``). */
export const OWN_FUNCTION = "custom_function";
/** The one behind a step that runs a macro (``{definition, params}``). */
export const MACRO = "macro";

const listKey = [...customKey, "list"] as const;
const readKey = ["custom-read"] as const;
const draftKey = ["macro-draft"] as const;
const runsKey = ["custom-runs"] as const;
/** The text settles for this long before its function is read again. */
export const READ_DELAY_MS = 400;

/** The operations of the project and of the library, and the steps that use one. */
export function useOwnOperations() {
  const project = useProject();
  return useQuery({
    queryKey: listKey,
    queryFn: () => getJson<OwnOperations>("/custom"),
    enabled: Boolean(project.data),
    staleTime: Infinity, // changes through the mutations below and the ones of the project, which refresh it
    retry: false,
  });
}

export interface FunctionReading {
  operation: OwnFunction | null;
  error: { message: string; line: number | null } | null;
}

/**
 * What a function says about itself (its fields, title and engine), read from its text without running it. ``null`` =
 * nothing to read. While the text is being written the last answer stays, with ``settling`` set.
 */
export function useReadFunction(source: string | null, delay = 0) {
  const delayed = useSettled(source, delay);
  const settled = delay ? delayed : source;
  const query = useQuery({
    queryKey: [...readKey, settled] as const,
    queryFn: () => sendJson<FunctionReading>("POST", "/custom/read", { source: settled }),
    enabled: settled !== null,
    placeholderData: (previous) => previous,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
  });
  return { ...query, settling: settled !== source || query.isPlaceholderData };
}

/** The macro a recorded step carries, as an operation; ``null`` = nothing to read. */
export function useReadMacro(definition: unknown) {
  return useQuery({
    queryKey: [...readKey, "macro", definition] as const,
    queryFn: () =>
      sendJson<{ operation: OwnMacro | null; error: FunctionReading["error"] }>("POST", "/custom/macros/read", { definition }),
    enabled: definition !== null,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
  });
}

/** What a macro is made from: steps of a dataset (``step_ids`` null: all the ones it can have) or itself. */
export type DraftSource = { dataset_id: string; step_ids: string[] | null } | { definition: MacroDefinition };

/** Every parameter a macro can ask for. While other steps are being read, the last answer stays. */
export function useMacroDraft(source: DraftSource) {
  return useQuery({
    queryKey: [...draftKey, source] as const,
    queryFn: () => sendJson<MacroDraft>("POST", "/custom/macros/draft", source),
    placeholderData: (previous) => previous,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export interface TryVariables {
  source: string;
  params: Record<string, unknown>;
  dataset_id: string;
  /** SHA-256 of the version it was opened from; null = a new function. */
  base_sha256: string | null;
}

/** Runs the function being written on the first rows of a dataset; nothing changes. */
export function useTryFunction() {
  return useMutation({
    mutationFn: (variables: TryVariables) =>
      withReview(() => sendJson<FunctionTry>("POST", "/custom/try", variables)),
  });
}

type Saved = OwnOperations & { name: string; written: string };

/** Requests that change the files of the operations: the lists come in the answer. */
function useOwnMutation<V, R extends OwnOperations>(request: (variables: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: ({ project, library, steps }) => {
      queryClient.setQueryData<OwnOperations>(listKey, { project, library, steps });
      return queryClient.invalidateQueries({ queryKey: projectKey }); // its list of operations and unsaved changes
    },
  });
}

export interface SaveFunctionVariables {
  source: string;
  scope: OwnScope;
  base_sha256: string | null;
  overwrite?: boolean;
}

export const useSaveFunction = () =>
  useOwnMutation((variables: SaveFunctionVariables) => sendJson<Saved>("POST", "/custom", variables));

export interface SaveMacroVariables {
  title: string;
  description: string;
  steps: MacroStep[];
  fields: Omit<MacroField, "param">[];
  scope: OwnScope;
  /** The macro being changed and the SHA-256 of the version it was opened from; without them, a new one. */
  name?: string;
  base_sha256?: string | null;
  overwrite?: boolean;
}

export const useSaveMacro = () =>
  useOwnMutation((variables: SaveMacroVariables) => sendJson<Saved>("POST", "/custom/macros", variables));

export const useImportFunction = () =>
  useOwnMutation((variables: { path: string; scope: OwnScope; overwrite?: boolean }) =>
    sendJson<Saved>("POST", "/custom/import", variables),
  );

/** Copies an operation of the project to the library, or the other way round (``to``: where it goes). */
export const useCopyOperation = () =>
  useOwnMutation(({ name, ...body }: { name: string; type: OwnKind; to: OwnScope; overwrite?: boolean }) =>
    sendJson<Saved>("POST", `/custom/operations/${encodeURIComponent(name)}/copy`, body),
  );

/** Takes an operation out of the project (its file is kept) or deletes it from the library. */
export const useRemoveOperation = () =>
  useOwnMutation(({ name, type, scope }: { name: string; type: OwnKind; scope: OwnScope }) =>
    sendJson<OwnOperations>("DELETE", `/custom/${scope}/${encodeURIComponent(name)}?type=${type}`),
  );

/** Refreshes everything that may have been waiting for code to be allowed, or for a function to run again. */
function useRefreshData() {
  const queryClient = useQueryClient();
  return (state: ProjectState | null) => {
    if (state) queryClient.setQueryData(projectKey, state);
    void queryClient.invalidateQueries({ queryKey: customKey });
    void queryClient.invalidateQueries({ queryKey: datasetsKey });
    void queryClient.invalidateQueries({ queryKey: ["pipelines"] });
    void queryClient.invalidateQueries({ queryKey: workflowsKey });
  };
}

/** The user reviewed this code (its SHA-256): it can run on this computer. */
export function useTrustFunctions() {
  const refresh = useRefreshData();
  return useMutation({
    mutationFn: (sha256: string[]) => sendJson<ProjectState | null>("POST", "/custom/trust", { sha256 }),
    onSuccess: refresh,
  });
}

/** Runs again the steps of a dataset that were stopped (a function cancelled or out of time). */
export function useRetrySteps() {
  const refresh = useRefreshData();
  return useMutation({
    mutationFn: (datasetId: string) => sendJson<ProjectState>("POST", `/datasets/${encodeURIComponent(datasetId)}/retry`),
    onSuccess: refresh,
  });
}

/** A step that uses an earlier version of an operation of the project. */
export interface OutdatedStep {
  dataset: DatasetEntry;
  step: Step;
  /** Position in the dataset's steps, from 1. */
  position: number;
}

/** The steps of the project that use another version of the operation ``name``. */
export function outdatedSteps(project: ProjectState | null | undefined, own: OwnOperations | undefined, name: string) {
  return (project?.manifest.datasets ?? []).flatMap((dataset): OutdatedStep[] =>
    dataset.steps.flatMap((step, index) => {
      const info = own?.steps[step.id];
      return info?.outdated && info.name === name ? [{ dataset, step, position: index + 1 }] : [];
    }),
  );
}

export type StepsUpdate = ProjectState & {
  updated: string[];
  failed: { dataset_id: string; name: string; code: string; message: string; details: Record<string, unknown> | null }[];
};

/** Gives steps the project's version of an operation: one change per dataset, which can be undone. */
export function useUpdateSteps() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation(({ name, steps }: { name: string; steps: OutdatedStep[] }) =>
    sendJson<StepsUpdate>("POST", `/custom/operations/${encodeURIComponent(name)}/update-steps`, {
      steps: steps.map((item) => ({ dataset_id: item.dataset.id, step_id: item.step.id })),
    }),
  );
  return {
    ...mutation,
    update: async (variables: { name: string; steps: OutdatedStep[] }) => {
      const state = await mutation.mutateAsync(variables);
      const changed = new Set(variables.steps.map((item) => item.dataset.id));
      await Promise.all([...changed].map((id) => queryClient.invalidateQueries({ queryKey: previewKey(id) })));
      return state;
    },
  };
}

/** A request has to take this long before asking what is running. */
const RUNS_DELAY_MS = 600;
const waits = (query: Query) => !["custom-runs", "health", "runs", "tasks"].includes(String(query.queryKey[0]));

/** The user's functions running now; asked only while a request of this window waits for its answer. */
export function useFunctionRuns(): FunctionRun[] {
  const waiting = useIsFetching({ predicate: waits }) + useIsMutating() > 0;
  const enabled = useSettled(waiting, RUNS_DELAY_MS) && waiting;
  const runs = useQuery({
    queryKey: runsKey,
    queryFn: () => getJson<FunctionRun[]>("/custom/runs"),
    enabled,
    refetchInterval: 1000,
    gcTime: 0,
    retry: false,
  });
  return (enabled && runs.data) || NO_RUNS;
}

const NO_RUNS: FunctionRun[] = [];

/** The user, or the time limit, stopped the function that ``error`` is about. */
export const wasStopped = (error: unknown) =>
  error instanceof ApiError && ["function_cancelled", "function_timed_out"].includes(error.code ?? "");

/** Stops a function: what was waiting for it ends with ``function_cancelled`` and changes nothing. */
export async function cancelFunction(runId: string): Promise<void> {
  await sendJson("POST", "/custom/cancel", { run_id: runId });
}
