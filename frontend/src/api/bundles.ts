import { getJson, runTask, sendJson } from "./client";
import type { ParameterType, Scalar } from "./parameters";
import { useProjectMutation } from "./projects";
import type { ProjectState } from "./types";
import type { Workflow, WorkflowNode } from "./workflows";

/** The two kinds of files with data: what the sources read and what was frozen or taken as a snapshot. */
export type DataRole = "data" | "snapshot";

/** A file with data that could go in a bundle. */
export interface CarriedFile {
  role: DataRole;
  /** What it is for: a dataset, a source or a step. */
  name: string;
  file: string;
  path: string;
  bytes: number | null;
  /** Something does not work without it. */
  needed: boolean;
  /** Why it cannot go. */
  refused: "missing" | "pickle" | null;
}

/** Something a bundle needs and does not have. ``file``: the place it would have in it. */
export interface Required {
  kind: DataRole | "component" | "parameter";
  name: string;
  file?: string | null;
}

/** What a bundle says of itself. */
export interface BundleInfo {
  name: string;
  created_at: string | null;
  written_by: Record<string, string>;
  bytes: number;
  python: string | null;
  /** ``version``: where it was made; ``installed``: the one here. */
  packages: { name: string; version: string | null; installed: string | null }[];
}

/** Code of users that comes in a file. */
export interface ComingFunction {
  name: string;
  sha256: string;
  /** This computer already lets it run. */
  trusted: boolean;
}

// -- a workflow -------------------------------------------------------------------------------------------------

/** What can go with a workflow. */
export interface WorkflowContents {
  files: CarriedFile[];
  /** How many runs its record has. */
  runs: number;
  /** The parameters that take their value from the project or from this computer. */
  inherited: { id: string; type: ParameterType; value: Scalar; level: "project" | "global" }[];
  /** The names of what it follows. */
  live: string[];
}

export interface WorkflowExport {
  folder: string;
  name: string;
  overwrite: boolean;
  format: "json" | "bundle";
  data: boolean;
  snapshots: boolean;
  runs: boolean;
  /** Which of the inherited parameters go with their value. */
  parameters: string[];
  /** What it follows is still followed, and who opens it needs it. */
  follow: boolean;
}

/** ``pinned``: the names of what the workflow followed, which stays in the file at the version it has now.
 *  ``inherited``: the parameters whose value came from outside, which the file has now as its own. */
export interface WorkflowWritten {
  written: string;
  bytes: number;
  pinned: string[];
  inherited: string[];
  requires: Required[];
}

const workflowUrl = (id: string) => `/workflows/${encodeURIComponent(id)}/export`;

export const readWorkflowContents = (id: string) => getJson<WorkflowContents>(workflowUrl(id));
export const exportWorkflow = (id: string, body: WorkflowExport) => runTask<WorkflowWritten>("POST", workflowUrl(id), body);

/** What a source of a received workflow reads. */
export interface ComingSource {
  /** The node that names it when it is imported. */
  node: string;
  name: string;
  file: string | null;
  path: string | null;
  /** ``inside`` the bundle, ``found`` where it says, ``missing``, or ``none``: it does not say which file it is. */
  status: "inside" | "found" | "missing" | "none";
  bytes: number | null;
  /** The dataset of the project with its name. */
  dataset: string | null;
}

/** Something else a received workflow needs and is not here. */
export interface Lacking {
  kind: Required["kind"];
  name: string;
  file?: string;
  nodes: Pick<WorkflowNode, "id" | "kind" | "label" | "config">[];
}

export interface ReceivedWorkflow extends BundleInfo {
  format: "json" | "bundle";
  /** How many nodes it has. */
  nodes: number;
  sources: ComingSource[];
  missing: Lacking[];
  functions: ComingFunction[];
  /** It brings the record of its runs. */
  runs: boolean;
}

export type SourceChoice = { dataset: string } | { file: string } | { own: true };

/** Look at a workflow file or a bundle. Nothing is written or run. */
export const inspectWorkflow = (path: string) => sendJson<ReceivedWorkflow>("POST", "/workflows/inspect", { path });

/** Copy what a file has into the project; nothing in it is run. ``sources``: by ``ComingSource.node``. */
export const useImportWorkflow = () =>
  useProjectMutation((v: { path: string; sources: Record<string, SourceChoice> }) =>
    runTask<ProjectState & { workflow: Workflow }>("POST", "/workflows/import", v));

// -- a project --------------------------------------------------------------------------------------------------

/** What goes in the bundle of a project only when it is asked for. */
export type ProjectPart = DataRole | "runs" | "script" | "version";

export interface ProjectContents {
  name: string;
  counts: Partial<Record<ProjectPart | "dataset" | "pipeline" | "operation" | "workflow", number>>;
  bytes: Partial<Record<string, number>>;
  files: CarriedFile[];
  parameters: { id: string; type: ParameterType; value: Scalar }[];
  /** What it takes from this computer, which never goes. */
  requires: Required[];
  /** What cannot be read. */
  left_out: LeftOut[];
}

export interface LeftOut {
  kind: "pipeline" | "operation" | "script" | "workflow";
  name: string;
  reason: "missing" | "unreadable";
}

export interface ProjectExport {
  folder: string;
  name: string;
  overwrite: boolean;
  include: ProjectPart[];
  parameters: string[];
}

export interface ProjectWritten {
  written: string;
  bytes: number;
  requires: Required[];
  left_out: LeftOut[];
}

/** The project of a bundle. Its lists have the names of what it brings. */
export interface ReceivedProject extends BundleInfo {
  datasets: string[];
  pipelines: string[];
  operations: string[];
  workflows: string[];
  scripts: string[];
  runs: boolean;
  /** Scripts that would hide a module of Python: they are not imported. */
  skipped: string[];
  /** Files it needs and does not have. ``place``: how each one is named when it is imported. */
  missing: { place: string; kind: DataRole; names: string[]; file: string }[];
  parameters: { name: string; type: ParameterType }[];
  functions: ComingFunction[];
}

export const readProjectContents = () => getJson<ProjectContents>("/project/bundle");
export const exportProject = (body: ProjectExport) => runTask<ProjectWritten>("POST", "/project/bundle", body);
/** Look at the project of a bundle. Nothing is written or run. */
export const inspectProject = (path: string) => sendJson<ReceivedProject>("POST", "/projects/bundle", { path });

/** Make a new project of what a bundle has, and open it. ``files``: what to read in the place of the missing ones. */
export const useImportProject = () =>
  useProjectMutation((v: { path: string; parent: string; name: string; discard: boolean; files: Record<string, string> }) =>
    runTask<ProjectState>("POST", "/projects/import", v), true);

/** Make a project of the user's own with the example of a module's guide, and open it. */
export const useOpenExample = () =>
  useProjectMutation((v: { module: string; language: string; discard: boolean }) =>
    runTask<ProjectState>("POST", "/projects/example", v), true);
