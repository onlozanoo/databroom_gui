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

/** What the text of a function of the user says about it (read by Core, never run). */
export interface OwnFunction extends Operation {
  /** The kind of table it works with; data of the other one is converted before and after. */
  engine: Engine;
  source: string;
  sha256: string;
}

/** A step as a macro has it. */
export interface MacroStep {
  function: string;
  kwargs: Record<string, unknown>;
}

/** Where a field of a macro puts its value: a parameter of one of its steps (from 0). */
export interface MacroTarget {
  step: number;
  param: string;
}

/** A macro's document, as its file and the steps that use it have it. */
export interface MacroDefinition {
  name: string;
  title: string;
  description: string;
  steps: MacroStep[];
  fields: { name: string; label: string; default?: unknown; targets: MacroTarget[] }[];
}

/** Several steps saved as one operation, with the fields it asks for. It has no code. */
export interface OwnMacro extends Operation {
  steps: MacroStep[];
  definition: MacroDefinition;
  sha256: string;
}

/** A parameter of the steps of a macro that is being made or changed. */
export interface MacroField {
  name: string;
  label: string | null;
  /** The macro asks for it; otherwise it always has this value. */
  ask: boolean;
  /** Null: not given. */
  value: unknown;
  /** Several when the steps use the same column. */
  targets: MacroTarget[];
  param: OperationParam;
}

/** POST /api/custom/macros/draft */
export interface MacroDraft {
  steps: MacroStep[];
  fields: MacroField[];
  /** The steps of the dataset it is made from. */
  step_ids: string[];
  /** The steps of the dataset that cannot be part of a macro, with the reason. */
  problems: Record<string, "unknown" | "own" | "cells" | "datasets" | "output">;
  /** The columns before the first step. */
  columns: string[] | null;
}

export type Engine = "pandas" | "polars";
/** ``auto``: Core chooses it from the size of the file. */
export type EngineChoice = "auto" | Engine;
/** The project's operations/ folder or the library on this computer. */
export type OwnScope = "project" | "library";

export type OwnKind = "function" | "macro";

interface OwnFile {
  type: OwnKind;
  scope: OwnScope;
  /** The name of the function or the macro, which is the one of its file. */
  name: string;
  title: string;
  path: string;
  updated_at: string | null;
  source: string | null;
  sha256: string | null;
  /** Its code can run on this computer: it was written here or the user reviewed it. Macros have no code. */
  trusted: boolean;
  /** Why the file cannot be used. */
  error: { code: string; message: string; line: number | null } | null;
  /** Of the project's: whether the library has the same code under that name, other code, or nothing. */
  library?: "same" | "different" | null;
}

/** An operation of the user: its file and, when it can be used, what its function or its macro says. */
export type OwnOperation = OwnFile & Partial<Omit<OwnFunction, keyof OwnFile>> & Partial<Pick<OwnMacro, "steps" | "definition">>;

/** A step that runs an operation of the user. */
export interface OwnStep {
  type: OwnKind;
  name: string;
  /** Title of the version the step carries. */
  title: string;
  sha256: string;
  trusted: boolean;
  /** The project has another version. */
  outdated: boolean;
}

/** GET /api/custom */
export interface OwnOperations {
  project: OwnOperation[];
  library: OwnOperation[];
  /** Per step id. */
  steps: Record<string, OwnStep>;
}

/** POST /api/custom/try: a function run on the first rows of a dataset. */
export interface FunctionTry {
  dataset_id: string;
  sample_rows: number;
  total_rows: number;
  engine: Engine;
  data_engine: Engine;
  result: { total_rows: number; total_columns: number; columns: ColumnInfo[]; rows: CellValue[][] } | null;
  error: { code: string; message: string; line: number | null; traceback: string; seconds?: number } | null;
  /** What it printed. */
  output: string;
  /** Both runs gave the same; null: the second one did not finish. */
  stable: boolean | null;
  elapsed: number;
}

/** A function running now. */
export interface FunctionRun {
  id: string;
  name: string;
  /** pickle: a file being opened, which can run code too. */
  kind: "function" | "pickle";
  limit: number;
  elapsed: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  datasets: number;
  pipelines: number;
  updated_at: string | null;
}

/** project.broom.json v2 (only the fields the UI reads are typed). */
export interface ProjectManifest {
  format: "databroom-project";
  version: number;
  id: string;
  name: string;
  sources: Record<string, DataSource>;
  datasets: DatasetEntry[];
  pipelines: PipelineEntry[];
  scripts: ScriptEntry[];
  snapshots: SnapshotEntry[];
  workflows?: { id: string; name: string; path: string; updated_at: string }[];
  ui: { active_dataset?: string | null; active_module?: string | null; active_view?: string | null };
  [key: string]: unknown;
}

/**
 * A snapshot: the frozen state of a dataset used by join / concat steps of other datasets (format v2).
 * Steps reference it by ``alias``.
 */
export interface SnapshotEntry {
  id: string;
  alias: string;
  name: string;
  /** Relative to the project folder (snapshots/…parquet). */
  path: string;
  sha256: string;
  rows: number;
  columns: number;
  schema: { name: string; dtype: string }[];
  /** The dataset it was taken from (``dataset`` null when it came with a pipeline). */
  origin: { dataset: string | null; name: string | null; state: string | null; pipeline?: string };
  created_at?: string;
  updated_at?: string;
}

/** How a snapshot stands now (``ProjectState.snapshots``). */
export interface SnapshotStatus {
  /** Datasets with a step that uses it. */
  used_by: string[];
  /** Its origin dataset is no longer in the project. */
  origin_missing: boolean;
  /** Its origin dataset changed since it was taken (decision D4). */
  outdated: boolean;
  file_missing: boolean;
  /** Why it could not be read (Core, English), or null. */
  error: string | null;
}

export interface DataSource {
  path: string;
  storage: "linked" | "copied";
  file_type?: string;
  read_options?: Record<string, unknown>;
  /** The pickle file this Parquet copy was made from. */
  converted_from?: string;
  /** The workflow it is a result of: the dataset is linked to it. */
  published?: { workflow: string; node: string; published_at?: string; [key: string]: unknown };
}

/** A history step: Core pipeline v2 fields plus GUI fields. */
export interface Step {
  id: string;
  enabled: boolean;
  function: string;
  args: unknown[];
  kwargs: Record<string, unknown>;
  /** What the user wrote about the step (Markdown). */
  comment?: string;
  /** "grid": an edit_cells or remove_rows step made in the table (the next change of that kind is merged into it). */
  source?: string;
  /** remove_rows made in the table: what its rows were chosen on (``ProjectState.rows_to_check``). */
  rows_state?: string;
}

export interface DatasetEntry {
  id: string;
  name: string;
  source?: string | null;
  steps: Step[];
  /** Work on these rows of the source (absent: on all of them). */
  sample?: { rows: number; take: SampleTake; seed?: number };
  /** Engine chosen when importing it (absent: automatic). */
  engine?: EngineChoice;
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
  /** Rows of a project pipeline applied to the dataset's source (GET /pipelines/{id}/preview). */
  pipeline_id?: string;
}

/** One column of ``DatasetProfile`` (Core ``ColumnProfile``). */
export interface ColumnProfile {
  name: string;
  dtype: string;
  category: "integer" | "float" | "boolean" | "datetime" | "text" | "category" | "mixed" | "other";
  missing: number;
  missing_percent: number;
  /** Distinct values without the missing ones; null when they cannot be compared (lists). */
  unique: number | null;
  /** Numbers and dates (ISO text); whole numbers too large for JavaScript come as text. */
  min: CellValue;
  max: CellValue;
  mean: CellValue;
  /** Most frequent values of the columns that are neither numbers nor dates. */
  top: { value: CellValue; count: number }[];
}

/** GET /api/datasets/{id}/profile: computed on every row of the state. */
export interface DatasetProfile {
  dataset_id: string;
  at: number | null;
  steps: number;
  engine: "pandas" | "polars";
  rows: number;
  total_columns: number;
  missing: number;
  missing_percent: number;
  duplicate_rows: number | null;
  memory_bytes: number;
  columns: ColumnProfile[];
}

/** A step of the history that fails when the history runs: it is kept, and the state before it is shown. */
export interface StepIssue {
  /** 0-based position in the dataset's steps. */
  index: number;
  function: string;
  /** Core's message (English). */
  message: string;
  /** The step fails because this snapshot is missing or changed. */
  snapshot?: string;
  /** Why a step that runs one of the user's functions stopped (``untrusted_code``, ``function_failed``,
   *  ``function_cancelled``, ``function_timed_out``), with the data of its message. */
  code?: string | null;
  details?: Record<string, unknown> | null;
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
  /** The dataset works on these rows of its source (``total_rows`` comes from them), not on all of them. */
  dataset_sample?: { rows: number; take: SampleTake } | null;
  /** A dataset it is combined with works on a sample (applying the step uses all its rows). */
  inputs_sampled?: boolean;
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

/** Which rows of a file a dataset works on when it does not load them all. */
export type SampleTake = "first" | "last" | "random";

/** Rows of a file; null when only reading it whole would tell. ``sample_rows``: the sample suggested (null: none). */
export interface RowCount {
  rows: number | null;
  sample_rows: number | null;
}

/** What a dataset's steps gave on every row of its source. */
export interface FullRun {
  rows: number;
  columns: number;
  source_rows: number;
  /** The step that fails there; ``rows`` and ``columns`` are then those of the state before it. */
  issue: StepIssue | null;
  /** How its columns differ from the sample's. */
  differences?: {
    only_full: string[];
    only_sample: string[];
    types: { name: string; sample: string; full: string }[];
  };
}

/** A dataset that works on some rows of its source. */
export interface SampleStatus {
  rows: number;
  take: SampleTake;
  /** Of random rows: the same one gives the same rows. */
  seed?: number;
  /** Its rows are at the same positions as in the whole dataset, so its cells can be edited. */
  editable: boolean;
  /** Null: not computed since the steps changed. */
  full: FullRun | null;
}

/** The copy of the unsaved changes, apart from the project file, to recover them after an unexpected close. */
export interface AutosaveStatus {
  /** Time of the last copy (ISO). */
  saved_at: string | null;
  /** ``in_use``: another window has the project open and keeps its own copy; ``failed``: it cannot be written. */
  problem: "in_use" | "failed" | null;
}

export interface ProjectState {
  path: string;
  temporary: boolean;
  dirty: boolean;
  /** Null: nothing is unsaved. */
  autosave?: AutosaveStatus | null;
  summary: ProjectSummary;
  manifest: ProjectManifest;
  /** History changes that can be undone, per dataset id (this app session only). */
  undo?: Record<string, number>;
  /** Undone changes that can be redone, per dataset id (this app session only). */
  redo?: Record<string, number>;
  /** Datasets whose state is built: their failing step, or null. */
  issues?: Record<string, StepIssue | null>;
  /** Per snapshot id. */
  snapshots?: Record<string, SnapshotStatus>;
  /** Updates of a snapshot that can be undone, per snapshot id (until the project is closed). */
  snapshot_undo?: Record<string, number>;
  /** Datasets that work on a sample, per dataset id. */
  samples?: Record<string, SampleStatus>;
  /** Datasets whose source polars could not read directly (Core read it with pandas), per dataset id. */
  fallbacks?: Record<string, { reason: string }>;
  /** Steps that remove rows by position and whose data changed since the rows were chosen, per dataset id. */
  rows_to_check?: Record<string, string[]>;
  /** This opening of the project: it changes when another project is opened (not on "save as project"). */
  session?: string;
  /** The unsaved text of the Code module's tabs kept in the recovery copy (recovered with the project). */
  editor?: EditorBackup;
}

/** Unsaved text of the Code module's tabs: scripts, functions of the user and generated code edited by hand. */
export interface EditorBackup {
  scripts?: { id: string; name: string; path: string; language: CodeLanguageId; code: string; saved: string }[];
  functions?: { scope: OwnScope | null; name: string | null; project: string | null; code: string; saved: string;
                base: string | null }[];
  drafts?: Record<string, { code: string; base: string }>;
}

/** A project or quick session with unsaved changes from a session that did not close. */
export interface RecoverableProject {
  path: string;
  name: string;
  temporary: boolean;
  saved_at: string | null;
  /** The project was saved afterwards somewhere else. */
  outdated: boolean;
  /** False: the copy is damaged and can only be discarded. */
  readable: boolean;
  /** Names of its datasets. */
  datasets: string[];
  /** Disk space of a quick session; null for a project. */
  bytes: number | null;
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

/** A data file of a folder that is imported whole. */
export interface FolderFile extends DataFileEntry {
  /** From the folder, with "/": other than the name for the files of subfolders. */
  relative_path: string;
  /** Seconds since 1970. */
  modified: number;
}

export interface FolderFiles {
  path: string;
  files: FolderFile[];
  /** The search ended before going through every subfolder. */
  truncated: boolean;
  /** Subfolders without permission to read them. */
  unreadable: string[];
}

/** Of a delimited text file: the separator it is read with when none is chosen, and the one its first lines show. */
export interface FileSeparators {
  separator: string;
  detected: string | null;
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

/** A script saved in the project's scripts/ folder (GUI 0.4). */
export interface ScriptEntry {
  id?: string;
  name?: string;
  path: string;
  /** Core code target: broom, pandas, polars, r or tsql. */
  language?: CodeLanguageId;
  /** The dataset it was generated from. */
  dataset?: string | null;
  updated_at?: string;
}

export type CodeLanguageId = "broom" | "pandas" | "polars" | "r" | "tsql";

/** A language code can be generated in (GET /code/languages). */
export interface CodeLanguage {
  id: CodeLanguageId;
  label: string;
  extension: string;
  /** A Jupyter notebook can be written in it (Core 0.9; never T-SQL). */
  notebook?: boolean;
  /** Its scripts can run from the app (Python always; R when Rscript is found; never T-SQL). */
  runnable?: boolean;
}

export type RunStatus = "running" | "succeeded" | "failed" | "cancelled" | "timed_out";

/** A script run in a child process (GET /runs, GET /runs/{id}). */
export interface RunInfo {
  id: string;
  script_id: string;
  /** File name and full path of the script. */
  name: string;
  path: string;
  /** Log file with the whole output. */
  log: string;
  status: RunStatus;
  exit_code: number | null;
  started_at: string;
  ended_at: string | null;
  /** Time limit in seconds. */
  timeout: number;
  /** Seconds since it started (until it ended). */
  elapsed: number;
  /** The last part of the output (GET /runs/{id} only); ``truncated``: older output is only in the log. */
  output?: string;
  truncated?: boolean;
}

/** Script lines (1-based, inclusive) written by the step at ``index`` (0-based position in the dataset's steps). */
export interface CodeSpan {
  index: number;
  first: number;
  last: number;
}

/** A step the language cannot express faithfully: the script stops there instead (1-based ``step``). */
export interface CodeProblem {
  /** Number of the operation in the script, from 1. */
  step: number;
  /** Position of its step in the dataset's steps (the script leaves out the disabled ones); null = unknown. */
  index?: number | null;
  operation: string;
  reason: string;
}

/** The script that rebuilds a dataset state from its source (GET /datasets/{id}/code). */
export interface GeneratedCode {
  dataset_id: string;
  /** The state it rebuilds: after ``at`` steps, or null for the current state. */
  at: number | null;
  /** Steps of the dataset. */
  steps: number;
  /** Operations the script repeats (the enabled steps before ``at`` that ran). */
  history_steps: number;
  language: CodeLanguageId;
  label: string;
  extension: string;
  /** Empty when there is no step to repeat. */
  code: string;
  problems: CodeProblem[];
  /** Read options of the source the script does not repeat. */
  notes: { code: "read_option"; option: string; value: string }[];
  issue: StepIssue | null;
  /** Lines of each step that wrote code; null when the installed Core does not report them. */
  spans?: CodeSpan[] | null;
  /** Code of a project pipeline applied to the dataset's source (GET /pipelines/{id}/code): its id and steps. */
  pipeline_id?: string;
  pipeline_steps?: PipelineStep[];
  /** The dataset works on a sample: the code was still generated with every row (see ``SampleStatus.full``). */
  sample?: SampleStatus | null;
}

/** A step of a pipeline file (every step of a pipeline runs). */
export interface PipelineStep {
  function: string;
  kwargs: Record<string, unknown>;
  /** Its description (Markdown). */
  comment?: string;
}
