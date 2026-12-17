import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, sendJson } from "./client";
import { datasetsKey, useProject, useProjectMutation } from "./projects";
import type { DatasetEntry, DatasetPreview, ProjectState } from "./types";

/** Rows shown by the basic table (v0.1); the full table with scrolling comes in v0.2. */
export const PREVIEW_ROWS = 500;

export const previewKey = (datasetId: string) => [...datasetsKey, datasetId, "preview"] as const;

/** The dataset selected in the workspace: the remembered one, else the first. */
export function useActiveDataset(): DatasetEntry | null {
  const project = useProject();
  const manifest = project.data?.manifest;
  if (!manifest || manifest.datasets.length === 0) return null;
  const wanted = manifest.ui.active_dataset;
  return manifest.datasets.find((dataset) => dataset.id === wanted) ?? manifest.datasets[0];
}

export function useDatasetPreview(datasetId: string | null | undefined) {
  return useQuery({
    queryKey: previewKey(datasetId ?? "none"),
    queryFn: () => getJson<DatasetPreview>(`/datasets/${encodeURIComponent(datasetId!)}/preview?limit=${PREVIEW_ROWS}`),
    enabled: Boolean(datasetId),
    staleTime: Infinity, // changes only through the mutations below, which refresh it
    retry: false,
  });
}

export interface ImportVariables {
  path: string;
  copy: boolean;
  name?: string;
  sep?: string;
  sheet?: string;
}

export const useImportDataset = () =>
  useProjectMutation((v: ImportVariables) => sendJson<ProjectState>("POST", "/datasets/import", v));

export const useSelectDataset = () =>
  useProjectMutation((datasetId: string) =>
    sendJson<ProjectState>("POST", "/project/active-dataset", { dataset_id: datasetId }),
  );

export interface StepVariables {
  datasetId: string;
  function: string;
  kwargs: Record<string, unknown>;
}

/** Runs a Core operation on a dataset; on success its preview is fetched again. */
export function useApplyStep() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation(({ datasetId, ...step }: StepVariables) =>
    sendJson<ProjectState>("POST", `/datasets/${encodeURIComponent(datasetId)}/steps`, step),
  );
  return {
    ...mutation,
    apply: async (variables: StepVariables) => {
      const state = await mutation.mutateAsync(variables);
      await queryClient.invalidateQueries({ queryKey: previewKey(variables.datasetId) });
      return state;
    },
  };
}

export function useRemoveDataset() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation((datasetId: string) =>
    sendJson<ProjectState>("DELETE", `/datasets/${encodeURIComponent(datasetId)}`),
  );
  return {
    ...mutation,
    remove: async (datasetId: string) => {
      const state = await mutation.mutateAsync(datasetId);
      queryClient.removeQueries({ queryKey: previewKey(datasetId) });
      return state;
    },
  };
}
