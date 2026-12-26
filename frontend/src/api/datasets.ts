import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { getJson, runTask, sendJson } from "./client";
import { datasetsKey, projectKey, useProject, useProjectMutation } from "./projects";
import type {
  CellValue,
  DatasetEntry,
  DatasetPreview,
  DatasetProfile,
  EngineChoice,
  FileSeparators,
  FolderFiles,
  ProjectState,
  RowWindow,
  SampleStatus,
  SampleTake,
  StepIssue,
  StepPreviewResult,
  StepTarget,
} from "./types";

/** Rows per request of the virtualized table; the preview carries the first window. */
export const PAGE_ROWS = 200;
/** Scrolling settles for this long before new row windows are requested. */
const WINDOW_DELAY_MS = 80;
/** Parameters settle for this long before the step preview is requested again. */
export const STEP_PREVIEW_DELAY_MS = 300;

export const previewKey = (datasetId: string) => [...datasetsKey, datasetId, "preview"] as const;
const rowsKey = (datasetId: string, at: number | null, revision: number, page: number) =>
  [...datasetsKey, datasetId, "rows", at ?? "current", revision, page] as const;
const atParam = (at: number | null | undefined) => (at === null || at === undefined ? "" : `&at=${at}`);

/** The dataset selected in the workspace: the remembered one, else the first. */
export function useActiveDataset(): DatasetEntry | null {
  const project = useProject();
  const manifest = project.data?.manifest;
  if (!manifest || manifest.datasets.length === 0) return null;
  const wanted = manifest.ui.active_dataset;
  return manifest.datasets.find((dataset) => dataset.id === wanted) ?? manifest.datasets[0];
}

/**
 * First rows and shape of the dataset's current state, or of the state after ``at`` steps (read-only view).
 * What the answer says about a failing step is copied into the project state (``issues``), where the rest of
 * the interface reads it.
 */
export function useDatasetPreview(datasetId: string | null | undefined, at: number | null = null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: [...previewKey(datasetId ?? "none"), at ?? "current"] as const,
    queryFn: async () => {
      const data = await getJson<DatasetPreview>(
        `/datasets/${encodeURIComponent(datasetId!)}/preview?limit=${PAGE_ROWS}${atParam(at)}`,
      );
      // the current state tells whether the history runs; an earlier one only reports a failure before it
      if (data.issue !== undefined && (data.issue || (data.at ?? null) === null)) {
        queryClient.setQueryData<ProjectState | null>(projectKey, (project) =>
          project ? { ...project, issues: { ...project.issues, [data.dataset_id]: data.issue ?? null } } : project,
        );
      }
      return data;
    },
    enabled: Boolean(datasetId),
    staleTime: Infinity, // changes only through the mutations below, which refresh it
    retry: false,
  });
}

/**
 * Schema and statistics of the state described by ``preview``, on all its rows (it can take seconds: it is
 * only asked for while a view that needs it is open). ``revision`` identifies that state, as in
 * ``useRowPages``, so the steps do not wait for it and figures of an older state are never shown.
 */
export function useDatasetProfile(preview: DatasetPreview, revision: number) {
  const id = preview.dataset_id;
  const at = preview.at ?? null;
  return useQuery({
    queryKey: [...datasetsKey, id, "profile", at ?? "current", revision] as const,
    queryFn: () =>
      getJson<DatasetProfile>(`/datasets/${encodeURIComponent(id)}/profile${at === null ? "" : `?at=${at}`}`),
    staleTime: Infinity,
    retry: false,
  });
}

export function useSettled<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * Rows ``first``..``last`` of the dataset state described by ``preview``, fetched in windows of
 * PAGE_ROWS. ``revision`` identifies that state (the preview's fetch time), so windows of an older
 * state are never mixed with the current one. Rows not loaded yet are ``undefined``.
 */
export function useRowPages(preview: DatasetPreview, revision: number, first: number, last: number) {
  const settledFirst = useSettled(first, WINDOW_DELAY_MS);
  const settledLast = useSettled(last, WINDOW_DELAY_MS);
  const pages: number[] = [];
  if (settledLast >= settledFirst) {
    for (let page = Math.floor(settledFirst / PAGE_ROWS); page <= Math.floor(settledLast / PAGE_ROWS); page++) {
      // the preview carries the first window, unless it was cut short
      if (page > 0 || preview.rows.length < Math.min(PAGE_ROWS, preview.total_rows)) pages.push(page);
    }
  }
  const id = preview.dataset_id;
  const at = preview.at ?? null;
  const results = useQueries({
    queries: pages.map((page) => ({
      queryKey: rowsKey(id, at, revision, page),
      queryFn: () =>
        getJson<RowWindow>(
          `/datasets/${encodeURIComponent(id)}/rows?offset=${page * PAGE_ROWS}&limit=${PAGE_ROWS}${atParam(at)}`,
        ),
      staleTime: Infinity,
      gcTime: 30_000,
      retry: false,
    })),
  });
  const loaded = new Map<number, CellValue[][]>();
  results.forEach((result, position) => {
    if (result.data) loaded.set(pages[position], result.data.rows);
  });
  const queryClient = useQueryClient();
  return {
    error: results.some((result) => result.isError),
    row(index: number): CellValue[] | undefined {
      if (index < preview.rows.length) return preview.rows[index];
      const page = Math.floor(index / PAGE_ROWS);
      const rows =
        loaded.get(page) ?? queryClient.getQueryData<RowWindow>(rowsKey(id, at, revision, page))?.rows;
      return rows?.[index - page * PAGE_ROWS];
    },
  };
}

/** Most cells one copy to the clipboard may hold (the backend's ``MAX_COPY_CELLS``). */
export const MAX_COPY_CELLS = 1_000_000;

export interface CopyResult {
  text: string;
  rows: number;
  columns: number;
  offset: number;
}

/**
 * Rows ``top`` .. ``bottom`` of the columns ``left`` .. ``right`` (0-based) of a dataset's state as
 * tab-separated text, built by the backend (the rows need not be loaded in the table).
 */
export function fetchCopy(
  datasetId: string,
  at: number | null,
  rect: { top: number; bottom: number; left: number; right: number },
  header: boolean,
): Promise<CopyResult> {
  const columns = Array.from({ length: rect.right - rect.left + 1 }, (_, i) => rect.left + i).join(",");
  const limit = rect.bottom - rect.top + 1;
  return getJson<CopyResult>(
    `/datasets/${encodeURIComponent(datasetId)}/copy?offset=${rect.top}&limit=${limit}&columns=${columns}` +
      `${header ? "&header=true" : ""}${atParam(at)}`,
  );
}

/** Identity of a dataset's history: changes with any step change (new, edited, moved, enabled...). */
export function historyRevision(dataset: DatasetEntry): string {
  return JSON.stringify(dataset.steps.map((step) => [step.id, step.enabled, step.function, step.args, step.kwargs]));
}

/**
 * Effect of ``function(**kwargs)`` on the first rows of a state of the dataset (Core runs it on a sample;
 * nothing changes): the current state for a new step (``target`` append, the default), the state before the
 * step being edited, or the state where a step is inserted (then the answer also checks the following steps).
 * ``kwargs`` null = the form is not valid yet, nothing is requested. Requests wait until the parameters
 * settle; the result is keyed by dataset history, target and parameters, so a late answer for older
 * parameters is never shown (and its request is aborted). While a new answer loads the previous one stays
 * visible with ``isPlaceholderData`` set.
 */
export function useStepPreview(
  dataset: DatasetEntry,
  fn: string,
  kwargs: Record<string, unknown> | null,
  target: StepTarget = { mode: "append" },
) {
  const wanted = kwargs ? JSON.stringify(kwargs) : null;
  const settled = useSettled(wanted, STEP_PREVIEW_DELAY_MS);
  const revision = historyRevision(dataset);
  const query = useQuery({
    queryKey: [...datasetsKey, dataset.id, "preview-step", revision, target, fn, settled] as const,
    queryFn: ({ signal }) =>
      sendJson<StepPreviewResult>(
        "POST",
        `/datasets/${encodeURIComponent(dataset.id)}/preview-step`,
        { function: fn, kwargs: JSON.parse(settled!), ...(target.mode === "append" ? {} : target) },
        signal,
      ),
    enabled: settled !== null && settled === wanted,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return { ...query, settling: wanted !== settled };
}

/**
 * Stops the previews of ``datasetId`` that are still loading: a change of the dataset would wait for them. It returns
 * how to ask for them again, when the change was not made.
 */
export function useStopStepPreview(datasetId: string) {
  const queryClient = useQueryClient();
  return () => {
    const filters = { queryKey: [...datasetsKey, datasetId, "preview-step"] };
    if (!queryClient.isFetching(filters)) return () => undefined;
    void queryClient.cancelQueries(filters);
    return () => void queryClient.invalidateQueries(filters);
  };
}

/** A file read by the import dialog: a file to import, or the source of a dataset (to read it in another way). */
export type ReadTarget = { path: string } | { dataset_id: string };

/** Read options chosen in the import dialog (omitted = Core's default). */
export interface ImportOptions {
  sep?: string;
  sheet?: string;
  encoding?: string;
  /** Of a pickle file: the user said they trust it. Without it, it is not read. */
  trusted?: boolean;
}

export interface ImportVariables extends ImportOptions {
  path: string;
  copy: boolean;
  name?: string;
  /** Rows to work on (``rows`` 0 = all); omitted = the backend decides from the size of the file. */
  sample?: { rows: number; take: SampleTake; seed?: number };
  engine?: EngineChoice;
  /** Make it the active dataset (by default). */
  activate?: boolean;
}

/** Encodings offered for delimited text (Core reads UTF-8 and falls back to latin-1 by default). */
export const ENCODINGS = ["utf-8", "latin-1", "cp1252"] as const;

/** Parameters settle for this long before the import preview is requested again. */
const IMPORT_PREVIEW_DELAY_MS = 250;

export interface ImportPreview {
  path: string;
  file_type: string;
  columns: string[];
  rows: CellValue[][];
  shown_rows: number;
  limit: number;
  /** Delimited text: the separator used, and the one detected in the first lines when none was chosen. */
  separator?: string;
  detected_separator?: string | null;
  encoding?: string | null;
  /** Excel: sheet names and the sheet shown. */
  sheets?: string[];
  sheet?: string | null;
  /** Pickle: columns stored as text, because Parquet cannot hold their values together. */
  as_text?: string[];
}

/**
 * The first rows of ``target`` read by Core with ``options`` (nothing is imported). Requested once the
 * options settle; an answer for older options is never shown (its request is aborted) and the previous
 * one stays visible, with ``isPlaceholderData`` set, while the next loads. ``options`` null = not valid yet.
 */
export function useImportPreview(target: ReadTarget | null, options: ImportOptions | null) {
  const wanted = target && options ? JSON.stringify({ ...target, ...options }) : null;
  const settled = useSettled(wanted, IMPORT_PREVIEW_DELAY_MS);
  const query = useQuery({
    queryKey: [...datasetsKey, "import-preview", settled] as const,
    queryFn: ({ signal }) => sendJson<ImportPreview>("POST", "/datasets/import-preview", JSON.parse(settled!), signal),
    enabled: settled !== null && settled === wanted,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return { ...query, settling: wanted !== settled };
}

/** The data files of a folder (and of its subfolders), to import them together. No file is opened. */
export function useDataFiles(folder: string, recursive: boolean) {
  const params = new URLSearchParams({ path: folder, ...(recursive ? { recursive: "true" } : {}) });
  return useQuery({
    queryKey: ["fs", "data-files", folder, recursive] as const,
    queryFn: ({ signal }) => getJson<FolderFiles>(`/fs/data-files?${params}`, signal),
    placeholderData: keepPreviousData,
    staleTime: Infinity, // the list does not change while the user chooses in it
    gcTime: 0,
    retry: false,
  });
}

/** Per path of a delimited text file: the separators its first lines show. */
export function useSeparators(paths: string[]) {
  return useQuery({
    queryKey: ["fs", "separators", paths] as const,
    queryFn: async ({ signal }) =>
      (await sendJson<{ separators: Record<string, FileSeparators> }>("POST", "/datasets/separators", { paths }, signal))
        .separators,
    enabled: paths.length > 0,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}

export const useImportDataset = () =>
  useProjectMutation((v: ImportVariables) => runTask<ProjectState>("POST", "/datasets/import", v));

export interface ReadVariables extends ImportOptions {
  datasetId: string;
  /** Rows to work on (``rows`` 0 = all). */
  sample: { rows: number; take: SampleTake; seed?: number };
  engine: EngineChoice;
}

/** What a dataset's source tells once it is read in another way: its rows and its tables. */
export function invalidateSource(queryClient: ReturnType<typeof useQueryClient>, datasetId: string) {
  void queryClient.invalidateQueries({ queryKey: [...datasetsKey, datasetId, "source-rows"] });
  return queryClient.invalidateQueries({ queryKey: previewKey(datasetId) });
}

/** Keep the source polars could not read directly as a Parquet file in the project (undoable). */
export function useSaveParquetCopy() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation((datasetId: string) =>
    runTask<ProjectState>("POST", `/datasets/${encodeURIComponent(datasetId)}/parquet-copy`),
  );
  return {
    ...mutation,
    run: async (datasetId: string) => {
      const state = await mutation.mutateAsync(datasetId);
      await invalidateSource(queryClient, datasetId);
      return state;
    },
  };
}

/** Read another file in the place of a dataset's, with the same steps. If the one before is not there, every dataset
 *  that read it reads this one; otherwise it can be undone. */
export function useChangeSource() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation(({ datasetId, path }: { datasetId: string; path: string }) =>
    runTask<ProjectState>("PUT", `/datasets/${encodeURIComponent(datasetId)}/source-file`, { path }),
  );
  return {
    ...mutation,
    run: async (variables: { datasetId: string; path: string }) => {
      const state = await mutation.mutateAsync(variables);
      await queryClient.invalidateQueries({ queryKey: datasetsKey });
      return state;
    },
  };
}

/** Read a dataset's source with other options, rows or engine; its steps are kept and run again (undoable). */
export function useSetRead() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation(({ datasetId, ...read }: ReadVariables) =>
    runTask<ProjectState>("PUT", `/datasets/${encodeURIComponent(datasetId)}/source`, read),
  );
  return {
    ...mutation,
    run: async (variables: ReadVariables) => {
      const state = await mutation.mutateAsync(variables);
      await invalidateSource(queryClient, variables.datasetId);
      return state;
    },
  };
}

export const useSelectDataset = () =>
  useProjectMutation((datasetId: string) =>
    sendJson<ProjectState>("POST", "/project/active-dataset", { dataset_id: datasetId }),
  );

export interface StepVariables {
  datasetId: string;
  function: string;
  kwargs: Record<string, unknown>;
  /** Insert at this position (0-based); omitted = a new last step. */
  index?: number;
  /** With ``index``: remove the steps from there on instead of running them again after the new step. */
  replace?: boolean;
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

/** Cells one edit, paste or clear may change (as the backend). */
export const MAX_EDIT_CELLS = 10_000;

export interface EditCellsVariables {
  datasetId: string;
  /** Top-left cell of the selection (positions) and its size. */
  row: number;
  column: number;
  height?: number;
  width?: number;
  /** edit: ``text`` goes in the cell; paste: ``text`` is tab-separated; clear: the selection is emptied. */
  mode: "edit" | "paste" | "clear";
  text?: string;
}

/** Edits cells of the current state (a Core edit_cells step; consecutive edits become one step). */
export function useEditCells() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation(({ datasetId, ...body }: EditCellsVariables) =>
    sendJson<ProjectState>("POST", `/datasets/${encodeURIComponent(datasetId)}/edit-cells`, body),
  );
  return {
    ...mutation,
    edit: async (variables: EditCellsVariables) => {
      const state = await mutation.mutateAsync(variables);
      await queryClient.invalidateQueries({ queryKey: previewKey(variables.datasetId) });
      return state;
    },
  };
}

export interface RemoveRowsVariables {
  datasetId: string;
  /** ``[first, last]`` ranges of positions, both included. */
  rows: [number, number][];
}

/** Removes rows of the current state (a Core remove_rows step; consecutive removals become one step). */
export function useRemoveRows() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation(({ datasetId, rows }: RemoveRowsVariables) =>
    sendJson<ProjectState>("POST", `/datasets/${encodeURIComponent(datasetId)}/remove-rows`, { rows }),
  );
  return {
    ...mutation,
    remove: async (variables: RemoveRowsVariables) => {
      const state = await mutation.mutateAsync(variables);
      await queryClient.invalidateQueries({ queryKey: previewKey(variables.datasetId) });
      return state;
    },
  };
}

/** What a request to describe a step changes: its text ("" removes it). */
export interface StepCommentVariables {
  datasetId: string;
  stepId: string;
  comment: string;
}

/** The longest description of a step (backend MAX_COMMENT). */
export const MAX_COMMENT = 10_000;

const patchStep = (datasetId: string, stepId: string, body: Record<string, unknown>) =>
  sendJson<ProjectState>("PATCH", `/datasets/${encodeURIComponent(datasetId)}/steps/${encodeURIComponent(stepId)}`, body);

/** Describes a step. No step runs, so the tables stay as they are. */
export const useStepComment = () =>
  useProjectMutation(({ datasetId, stepId, comment }: StepCommentVariables) => patchStep(datasetId, stepId, { comment }));

/** The rows a step removes are the right ones, though something before it changed. */
export const useAcceptRows = () =>
  useProjectMutation(({ datasetId, stepId }: { datasetId: string; stepId: string }) =>
    patchStep(datasetId, stepId, { rows_checked: true }),
  );

export interface BranchVariables {
  datasetId: string;
  /** The new dataset starts from the state after this many steps (0 = the source). */
  at: number;
  name: string;
  /** A new step added to it. */
  step?: { function: string; kwargs: Record<string, unknown> };
}

/**
 * A new dataset with the same source and a copy of the first ``at`` steps (decision D3); it becomes the
 * active dataset and the original does not change.
 */
export const useBranchDataset = () =>
  useProjectMutation(({ datasetId, ...body }: BranchVariables) =>
    sendJson<ProjectState & { dataset_id: string }>("POST", `/datasets/${encodeURIComponent(datasetId)}/branch`, body),
  );

/** Undo the last history change (kept to be redone) or redo it; the dataset's tables are fetched again. */
function useHistoryAction(action: "undo" | "redo") {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation((datasetId: string) =>
    sendJson<ProjectState>("POST", `/datasets/${encodeURIComponent(datasetId)}/${action}`),
  );
  return {
    ...mutation,
    run: async (datasetId: string) => {
      const state = await mutation.mutateAsync(datasetId);
      await invalidateSource(queryClient, datasetId); // the change undone may be how its source is read
      return state;
    },
  };
}

export const useUndo = () => useHistoryAction("undo");
export const useRedo = () => useHistoryAction("redo");

/** A change to one step of a dataset's history (Core ``history``); the backend runs the steps again. */
export type StepChange =
  | { kind: "edit"; datasetId: string; stepId: string; function: string; kwargs: Record<string, unknown> }
  | { kind: "enable"; datasetId: string; stepId: string; enabled: boolean }
  | { kind: "move"; datasetId: string; stepId: string; to: number }
  | { kind: "remove"; datasetId: string; stepId: string };

function sendStepChange(change: StepChange): Promise<ProjectState> {
  const url = `/datasets/${encodeURIComponent(change.datasetId)}/steps/${encodeURIComponent(change.stepId)}`;
  switch (change.kind) {
    case "edit":
      return sendJson<ProjectState>("PUT", url, { function: change.function, kwargs: change.kwargs });
    case "enable":
      return patchStep(change.datasetId, change.stepId, { enabled: change.enabled });
    case "move":
      return sendJson<ProjectState>("POST", `${url}/move`, { to: change.to });
    case "remove":
      return sendJson<ProjectState>("DELETE", url);
  }
}

/** Edits, enables / disables, moves or removes a step; the dataset's tables are fetched again. */
export function useStepChange() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation(sendStepChange);
  return {
    ...mutation,
    change: async (change: StepChange) => {
      const state = await mutation.mutateAsync(change);
      await queryClient.invalidateQueries({ queryKey: previewKey(change.datasetId) });
      return state;
    },
  };
}

/** The dataset's failing step, if any (known once the backend has built the dataset). */
export function useDatasetIssue(dataset: DatasetEntry | null | undefined): StepIssue | null {
  const project = useProject();
  return (dataset && project.data?.issues?.[dataset.id]) || null;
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

/** Formats Core can write (``file_io.write_file``), in menu order. */
export const EXPORT_FORMATS = ["csv", "xlsx", "json", "parquet"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportVariables {
  datasetId: string;
  folder: string;
  name: string;
  format: ExportFormat;
  /** Export the state after this many steps (an earlier state being viewed); null = the current state. */
  at: number | null;
  overwrite?: boolean;
}

export interface ExportResult {
  dataset_id: string;
  written: string;
  format: ExportFormat;
  rows: number;
  columns: number;
  at: number | null;
  steps: number;
  sample?: SampleStatus | null;
}

/** Writes the dataset's data to a file with Core. The project does not change (the file is not added to it). */
export const useExportDataset = () =>
  useMutation({
    mutationFn: ({ datasetId, at, ...body }: ExportVariables) =>
      runTask<ExportResult>("POST", `/datasets/${encodeURIComponent(datasetId)}/export`, {
        ...body,
        ...(at === null ? {} : { at }),
      }),
  });
