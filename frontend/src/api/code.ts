import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, runTask, sendJson } from "./client";
import { historyRevision } from "./datasets";
import { datasetsKey, useProject, useProjectMutation } from "./projects";
import { noteSample } from "./samples";
import type {
  CodeLanguage, CodeLanguageId, DatasetEntry, DatasetPreview, GeneratedCode, PipelineEntry, ProjectState, ScriptEntry,
} from "./types";

export function useCodeLanguages() {
  return useQuery({
    queryKey: ["code", "languages"],
    queryFn: () => getJson<CodeLanguage[]>("/code/languages"),
    staleTime: Infinity,
  });
}

/**
 * Identity of what a dataset's code depends on: its steps (their descriptions are in it) and the snapshots of the
 * project. Part of the query key, so the code is generated again after any history change or snapshot update.
 */
function codeRevision(dataset: DatasetEntry, project: ProjectState | null | undefined): string {
  const steps = dataset.steps.map((step) => [
    step.function, step.args ?? [], step.kwargs ?? {}, step.enabled, step.comment ?? "",
  ]);
  const snapshots = (project?.manifest.snapshots ?? []).map((entry) => [entry.alias, entry.sha256]);
  return JSON.stringify([dataset.source, steps, snapshots]);
}

/** The script that rebuilds the dataset's current state, or the state after ``at`` steps, from its source. */
export function useGeneratedCode(dataset: DatasetEntry | null, language: CodeLanguageId, at: number | null,
                                 enabled = true) {
  const project = useProject();
  const queryClient = useQueryClient();
  const revision = dataset ? codeRevision(dataset, project.data) : "";
  return useQuery({
    queryKey: [...datasetsKey, dataset?.id ?? "none", "code", language, at ?? "current", revision] as const,
    queryFn: async ({ signal }) => {
      const data = await runTask<GeneratedCode>(
        "GET",
        `/datasets/${encodeURIComponent(dataset!.id)}/code?language=${language}${at === null ? "" : `&at=${at}`}`,
        undefined,
        signal,
      );
      noteSample(queryClient, dataset!.id, historyRevision(dataset!), data.sample);
      return data;
    },
    enabled: Boolean(dataset) && enabled,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/**
 * Identity of what a pipeline's code depends on: the pipeline file as saved (its entry changes when it is saved
 * again), the dataset's source (and the rows of it in use) and the snapshots of the project.
 */
function pipelineRevision(pipeline: PipelineEntry, dataset: DatasetEntry, project: ProjectState | null | undefined) {
  const snapshots = (project?.manifest.snapshots ?? []).map((entry) => [entry.alias, entry.sha256]);
  return JSON.stringify([pipeline.path, pipeline.steps ?? null, pipeline.updated_at ?? null, dataset.source,
                         dataset.sample ?? null, snapshots]);
}

const pipelinesKey = ["pipelines"] as const;

/** The script that applies a project pipeline (its first ``at`` steps, or all) to a dataset's source file. */
export function usePipelineCode(pipeline: PipelineEntry | null, dataset: DatasetEntry | null, language: CodeLanguageId,
                                at: number | null, enabled = true) {
  const project = useProject();
  const revision = pipeline && dataset ? pipelineRevision(pipeline, dataset, project.data) : "";
  return useQuery({
    queryKey: [...pipelinesKey, pipeline?.id ?? "none", "code", dataset?.id ?? "none", language, at ?? "all", revision],
    queryFn: ({ signal }) =>
      runTask<GeneratedCode>(
        "GET",
        `/pipelines/${encodeURIComponent(pipeline!.id)}/code?dataset=${encodeURIComponent(dataset!.id)}` +
          `&language=${language}${at === null ? "" : `&at=${at}`}`,
        undefined,
        signal,
      ),
    enabled: Boolean(pipeline && dataset) && enabled,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** The first rows of a project pipeline (its first ``at`` steps, or all) applied to a dataset's source. */
export function usePipelinePreview(pipeline: PipelineEntry | null, dataset: DatasetEntry | null, at: number | null,
                                   limit: number) {
  const project = useProject();
  const revision = pipeline && dataset ? pipelineRevision(pipeline, dataset, project.data) : "";
  return useQuery({
    queryKey: [...pipelinesKey, pipeline?.id ?? "none", "preview", dataset?.id ?? "none", at ?? "all", revision],
    queryFn: () =>
      getJson<DatasetPreview>(
        `/pipelines/${encodeURIComponent(pipeline!.id)}/preview?dataset=${encodeURIComponent(dataset!.id)}` +
          `&limit=${limit}${at === null ? "" : `&at=${at}`}`,
      ),
    enabled: Boolean(pipeline && dataset),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export interface SaveScriptVariables {
  name: string;
  language: CodeLanguageId;
  code: string;
  dataset_id?: string | null;
  /** Export to this folder; omitted = the project's scripts/ folder (listed in the project). */
  folder?: string;
  overwrite?: boolean;
}

/** Writes a script; ``written`` is the path of the file. */
export const useSaveScript = () =>
  useProjectMutation((variables: SaveScriptVariables) =>
    sendJson<ProjectState & { written: string }>("POST", "/scripts", variables),
  );

export interface ExportNotebookVariables {
  datasetId: string;
  /** The code of this project pipeline applied to the dataset's source; omitted = the dataset's own code. */
  pipelineId?: string;
  language: CodeLanguageId;
  /** The state after ``at`` steps; null = the current state. */
  at: number | null;
  name: string;
  /** Export to this folder; omitted = the project's scripts/ folder (not listed: an export). */
  folder?: string;
  overwrite?: boolean;
}

/** Writes the dataset's code (or a pipeline's applied to it) as a Jupyter notebook (a cell per step); ``written``
 *  is the path of the file. */
export function useExportNotebook() {
  return useMutation({
    mutationFn: ({ datasetId, pipelineId, ...body }: ExportNotebookVariables) =>
      pipelineId
        ? runTask<{ written: string }>("POST", `/pipelines/${encodeURIComponent(pipelineId)}/notebook`,
                                       { ...body, dataset_id: datasetId })
        : runTask<{ written: string }>("POST", `/datasets/${encodeURIComponent(datasetId)}/notebook`, body),
  });
}

/** Reads a script of the project (its entry and text). */
export function useReadScript() {
  return useMutation({
    mutationFn: (scriptId: string) =>
      getJson<{ script: ScriptEntry; code: string }>(`/scripts/${encodeURIComponent(scriptId)}`),
  });
}

/** Takes a script out of the project's list (its file is kept). */
export const useRemoveScript = () =>
  useProjectMutation((scriptId: string) =>
    sendJson<ProjectState>("DELETE", `/scripts/${encodeURIComponent(scriptId)}`),
  );
