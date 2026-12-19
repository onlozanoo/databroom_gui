import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";

import { getJson, sendJson } from "./client";
import { datasetsKey, useProject, useProjectMutation } from "./projects";
import type { CodeLanguage, CodeLanguageId, DatasetEntry, GeneratedCode, ProjectState, ScriptEntry } from "./types";

export function useCodeLanguages() {
  return useQuery({
    queryKey: ["code", "languages"],
    queryFn: () => getJson<CodeLanguage[]>("/code/languages"),
    staleTime: Infinity,
  });
}

/**
 * Identity of what a dataset's code depends on: its steps and the snapshots of the project. Part of the
 * query key, so the code is generated again after any history change or snapshot update.
 */
function codeRevision(dataset: DatasetEntry, project: ProjectState | null | undefined): string {
  const steps = dataset.steps.map((step) => [step.function, step.args ?? [], step.kwargs ?? {}, step.enabled]);
  const snapshots = (project?.manifest.snapshots ?? []).map((entry) => [entry.alias, entry.sha256]);
  return JSON.stringify([dataset.source, steps, snapshots]);
}

/** The script that rebuilds the dataset's current state, or the state after ``at`` steps, from its source. */
export function useGeneratedCode(dataset: DatasetEntry | null, language: CodeLanguageId, at: number | null,
                                 enabled = true) {
  const project = useProject();
  const revision = dataset ? codeRevision(dataset, project.data) : "";
  return useQuery({
    queryKey: [...datasetsKey, dataset?.id ?? "none", "code", language, at ?? "current", revision] as const,
    queryFn: () =>
      getJson<GeneratedCode>(
        `/datasets/${encodeURIComponent(dataset!.id)}/code?language=${language}${at === null ? "" : `&at=${at}`}`,
      ),
    enabled: Boolean(dataset) && enabled,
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
  language: CodeLanguageId;
  /** The state after ``at`` steps; null = the current state. */
  at: number | null;
  name: string;
  /** Export to this folder; omitted = the project's scripts/ folder (not listed: an export). */
  folder?: string;
  overwrite?: boolean;
}

/** Writes the dataset's code as a Jupyter notebook (a cell per step); ``written`` is the path of the file. */
export function useExportNotebook() {
  return useMutation({
    mutationFn: ({ datasetId, ...body }: ExportNotebookVariables) =>
      sendJson<{ written: string }>("POST", `/datasets/${encodeURIComponent(datasetId)}/notebook`, body),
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
