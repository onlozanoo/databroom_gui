/** Shapes returned by the FastAPI backend (src/databroom_gui/api/routes). */

export interface Health {
  status: "ok";
  gui_version: string;
  core_version: string;
  languages: Record<string, string>;
}

export interface OperationParam {
  name: string;
  kind: string;
  required: boolean;
  default: unknown;
  choices: unknown[];
  nullable: boolean;
  help: string;
}

/** One entry of the Core operation registry (OperationSpec.describe()). */
export interface Operation {
  name: string;
  category: string;
  category_label: string;
  kind: string;
  summary: string;
  preset: boolean;
  legacy: boolean;
  order_sensitive: boolean;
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
  datasets: { id: string; name?: string; source?: string | null; steps: unknown[] }[];
  pipelines: { id: string; name?: string; path: string }[];
  scripts: { id?: string; name?: string; path: string }[];
  snapshots: { id?: string; name?: string; path: string }[];
  ui: { active_dataset?: string | null; active_module?: string | null };
  [key: string]: unknown;
}

export interface ProjectState {
  path: string;
  temporary: boolean;
  dirty: boolean;
  summary: ProjectSummary;
  manifest: ProjectManifest;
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

export interface FolderListing {
  path: string;
  parent: string | null;
  is_project: boolean;
  entries: FolderEntry[];
  truncated: boolean;
  roots: string[];
  shortcuts: { id: "home" | "documents" | "projects"; path: string }[];
  default_projects_dir: string;
}
