import { useIsMutating, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { ApiError, getJson, runTask, sendJson } from "./client";
import { historyRevision, previewKey, useSettled, type ImportOptions, type ReadTarget } from "./datasets";
import { datasetsKey, projectKey, useProject } from "./projects";
import type { DatasetEntry, ProjectState, RowCount, SampleStatus, SampleTake } from "./types";

/** Read options settle for this long before the rows are counted again. */
const COUNT_DELAY_MS = 250;

/** The rows the dataset works on, when they are not all the rows of its source. */
export function useSample(dataset: DatasetEntry | null | undefined): SampleStatus | null {
  const project = useProject();
  return (dataset && project.data?.samples?.[dataset.id]) || null;
}

/** Rows of a file before importing it (or of a dataset's source read in another way). ``options`` null = not valid
 *  yet; ``settling`` = about to count again. */
export function useCountRows(target: ReadTarget | null, options: ImportOptions | null) {
  const file = target ? JSON.stringify(target) : null;
  const wanted = target && options ? JSON.stringify({ ...target, ...options }) : null;
  const settled = useSettled(wanted, COUNT_DELAY_MS);
  const query = useQuery({
    queryKey: [...datasetsKey, "count-rows", file, settled] as const,
    queryFn: ({ signal }) => sendJson<RowCount>("POST", "/datasets/count-rows", JSON.parse(settled!), signal),
    enabled: settled !== null && settled === wanted,
    // with other options of the same file, its last count stays while the new one arrives
    placeholderData: (previous, query) => (query?.queryKey[2] === file ? previous : undefined),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return { ...query, settling: wanted !== settled };
}

/** Rows of a dataset's source file (``rows`` null: not known without reading it whole). */
export function useSourceRows(datasetId: string | null) {
  return useQuery({
    queryKey: [...datasetsKey, datasetId ?? "none", "source-rows"] as const,
    queryFn: () => getJson<RowCount>(`/datasets/${encodeURIComponent(datasetId!)}/source-rows`),
    enabled: datasetId !== null,
    staleTime: Infinity,
    retry: false,
  });
}

/** Choose the rows a dataset works on (``rows`` 0 = all); its steps run on them and its tables load again. */
export function useSetSample() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ datasetId, ...sample }: { datasetId: string; rows: number; take: SampleTake; seed?: number }) =>
      runTask<ProjectState>("PUT", `/datasets/${encodeURIComponent(datasetId)}/sample`, sample),
    onSuccess: (state, { datasetId }) => {
      queryClient.setQueryData(projectKey, state);
      return queryClient.invalidateQueries({ queryKey: previewKey(datasetId) });
    },
  });
}

const processKey = (datasetId: string) => ["process-all", datasetId] as const;

/** Run the dataset's steps on every row of its source; the result is in ``ProjectState.samples``. */
export function useProcessAll(datasetId: string) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationKey: processKey(datasetId),
    mutationFn: () => runTask<ProjectState | null>("POST", `/datasets/${encodeURIComponent(datasetId)}/process-all`),
    onSuccess: (state) => queryClient.setQueryData(projectKey, state),
  });
  // also true when it was started before this view was left and opened again
  const running = useIsMutating({ mutationKey: processKey(datasetId) }) > 0;
  return { ...mutation, running };
}

/**
 * Exports and code also process every row: what they say about it goes into the project state, where the rest of
 * the interface reads it. Not when the dataset's steps changed since the request (``revision``).
 */
export function noteSample(queryClient: QueryClient, datasetId: string, revision: string | null, sample: unknown) {
  if (!sample) return;
  queryClient.setQueryData<ProjectState | null>(projectKey, (project) => {
    const dataset = project?.manifest.datasets.find((item) => item.id === datasetId);
    if (!project || !dataset || !project.samples?.[datasetId]) return project;
    if (revision !== null && historyRevision(dataset) !== revision) return project;
    return { ...project, samples: { ...project.samples, [datasetId]: sample as SampleStatus } };
  });
}

/** Same as ``noteSample`` for a request that a step failing on the whole dataset stopped. */
export function noteFullFailure(queryClient: QueryClient, error: unknown) {
  if (error instanceof ApiError && error.code === "step_failing_full" && typeof error.details?.dataset_id === "string") {
    noteSample(queryClient, error.details.dataset_id, null, error.details.sample);
  }
}
