/** Shapes returned by the FastAPI backend (src/databroom_gui/api/routes). */

export interface Health {
  status: "ok";
  gui_version: string;
  core_version: string;
  languages: Record<string, string>;
}

export interface OperationParam {
  name: string;
  /** Param.kind in the Core registry: column, columns, new_column, str, int, float, bool, choice, mapping,
   * list, condition, expression, any, dataset, datasets. */
  kind: string;
  required: boolean;
  default: unknown;
  choices: unknown[];
  nullable: boolean;
  /** Translated by Core (guides.param_help). */
  help: string;
  min: number | null;
  max: number | null;
  must_exist: boolean;
  ui: Record<string, unknown>;
}

/** One entry of the Core operation registry (OperationSpec.describe() + translated texts). */
export interface Operation {
  name: string;
  category: string;
  category_label: string;
  kind: string;
  summary: string;
  /** Title and description from the operation's Core guide, translated. */
  title: string;
  description: string;
  preset: boolean;
  legacy: boolean;
  order_sensitive: boolean;
  /** A preview on the first rows gives exactly those rows of the full result. */
  row_local: boolean;
  /** Obsolete operation: the one to use instead. */
  deprecated_by: string | null;
  params: OperationParam[];
  example: Record<string, unknown> | null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  datasets: number;
  pipelines: number;
  updated_at: string | null;
}

/** project.broom.json v1 (only the fields the UI reads are typed). */
export interface ProjectManifest {
  format: "databroom-project";
  version: number;
  id: string;
  name: string;
  sources: Record<string, DataSource>;
  datasets: DatasetEntry[];
  pipelines: PipelineEntry[];
  scripts: { id?: string; name?: string; path: string }[];
  snapshots: { id?: string; name?: string; path: string }[];
  ui: { active_dataset?: string | null; active_module?: string | null };
  [key: string]: unknown;
}

export interface DataSource {
  path: string;
  storage: "linked" | "copied";
  file_type?: string;
  read_options?: Record<string, unknown>;
}

/** A history step: Core pipeline v2 fields plus GUI fields. */
export interface Step {
  id: string;
  enabled: boolean;
  function: string;
  args: unknown[];
  kwargs: Record<string, unknown>;
  /** "grid": an edit_cells step made by editing the table (the next edit there is merged into it). */
  source?: string;
}

export interface DatasetEntry {
  id: string;
  name: string;
  source?: string | null;
  steps: Step[];
}

export type CellValue = string | number | boolean | null;

export interface ColumnInfo {
  name: string;
  dtype: string;
  missing: number;
}

/** GET /api/datasets/{id}/preview: the first rows of the current state and its full shape. */
export interface DatasetPreview {
  dataset_id: string;
  engine: "pandas" | "polars";
  total_rows: number;
  total_columns: number;
  shown_rows: number;
  columns: ColumnInfo[];
  rows: CellValue[][];
  /** Steps included when an earlier state was requested (``?at=``); null/absent for the current state. */
  at?: number | null;
  /** Steps of the dataset's history. */
  steps?: number;
  /** The first failing step when known; the data shown is then the state before it. */
  issue?: StepIssue | null;
}

/** A step of the history that fails when the history runs: it is kept, and the state before it is shown. */
export interface StepIssue {
  /** 0-based position in the dataset's steps. */
  index: number;
  function: string;
  /** Core's message (English). */
  message: string;
}

/** How one step behaves when the steps run on a sample (Core ``check_steps``). */
export interface StepCheck {
  index: number;
  function: string | null;
  status: "ok" | "error" | "disabled" | "not_run";
  message: string | null;
  columns: { name: string; dtype: string }[] | null;
}

export interface StepsCheck {
  ok: boolean;
  first_error: number | null;
  total_rows: number;
  sample_rows: number;
  sampled: boolean;
  steps: StepCheck[];
}

/**
 * ``POST /datasets/{id}/preview-step``: one operation run by Core on the first ``sample_rows`` rows of the
 * current state, without changing it. ``rows`` are the first rows of the result (``result_rows`` in all).
 */
export interface StepPreviewResult {
  dataset_id: string;
  function: string;
  total_rows: number;
  sample_rows: number;
  /** The sample did not include every row. */
  sampled: boolean;
  /** The operation works row by row: its result on the sample is the sample of the full result. */
  row_local: boolean;
  /** Sampled and not row_local: the full run may differ for these rows too. */
  approximate: boolean;
  result_rows: number;
  result_columns: number;
  columns: ColumnInfo[];
  rows: CellValue[][];
  /** Editing or inserting: the step's position (null when appending). */
  at?: number | null;
  mode?: StepTarget["mode"];
  /** Editing or inserting: how the steps from ``at`` on behave with the change (on the same sample). */
  later?: StepsCheck;
}

/** Where a step goes: a new last step, new parameters for the step at ``at``, or a new step at ``at``. */
export type StepTarget = { mode: "append" } | { mode: "edit"; at: number } | { mode: "insert"; at: number };

/** A window of rows of a dataset's current state (``GET /datasets/{id}/rows``). */
export interface RowWindow {
  dataset_id: string;
  total_rows: number;
  offset: number;
  rows: CellValue[][];
}

export interface ProjectState {
  path: string;
  temporary: boolean;
  dirty: boolean;
  summary: ProjectSummary;
  manifest: ProjectManifest;
  /** History changes that can be undone, per dataset id (this app session only). */
  undo?: Record<string, number>;
  /** Undone changes that can be redone, per dataset id (this app session only). */
  redo?: Record<string, number>;
  /** Datasets whose state is built: their failing step, or null. */
  issues?: Record<string, StepIssue | null>;
}

export interface RecentProject {
  path: string;
  name: string;
  datasets: number;
  last_opened: string;
  available: boolean;
}

export interface FolderEntry {
  name: string;
  path: string;
  is_project: boolean;
}

/** A pipeline saved in the project (``pipelines/<name>.json``, Core pipeline v2). */
export interface PipelineEntry {
  id: string;
  name?: string;
  /** Relative to the project folder. */
  path: string;
  steps?: number;
  updated_at?: string;
}

export interface DataFileEntry {
  name: string;
  path: string;
  file_type: string;
  size: number;
}

export interface FolderListing {
  path: string;
  parent: string | null;
  is_project: boolean;
  entries: FolderEntry[];
  /** Importable data files (only when listed with files=true). */
  files: DataFileEntry[];
  truncated: boolean;
  roots: string[];
  shortcuts: { id: "home" | "documents" | "projects"; path: string }[];
  default_projects_dir: string;
}
