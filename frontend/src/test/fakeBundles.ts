/** The part of the fake server that writes and receives workflows and projects in one file. */
import type {
  BundleInfo, ProjectContents, ReceivedProject, ReceivedWorkflow, Required, WorkflowContents,
} from "../api/bundles";
import type { WorkflowDocument } from "../api/workflows";

export interface FakeBundles {
  /** What a workflow file says it brings, over having everything it needs. */
  received: Record<string, Partial<ReceivedWorkflow>>;
  /** What can go with any workflow, and what the file written needs. */
  contents: Partial<WorkflowContents>;
  requires: Required[];
  /** The bundles of projects by their path: what each one brings, or the error of looking at it. */
  projects: Record<string, Partial<ReceivedProject> | string>;
  /** What can go with the open project. */
  project: Partial<ProjectContents>;
}

export const noBundles = (): FakeBundles => ({ received: {}, contents: {}, requires: [], projects: {}, project: {} });

const info = (name: string): BundleInfo => ({
  name, created_at: "2026-12-24T10:00:00Z", written_by: { databroom_gui: "1.0.2", databroom: "1.0.2" }, bytes: 4096, python: "3.12.1",
  packages: [{ name: "pandas", version: "3.0.0", installed: "2.3.3" }],
});

export const receivedWorkflow = (document: WorkflowDocument, over: Partial<ReceivedWorkflow> = {}): ReceivedWorkflow => ({
  ...info(document.name), format: "json", nodes: document.definition.nodes.length, sources: [], missing: [], functions: [], runs: false,
  ...over,
});

export const receivedProject = (over: Partial<ReceivedProject> = {}): ReceivedProject => ({
  ...info("Ventas"), datasets: ["ventas"], pipelines: [], operations: [], workflows: [], scripts: [], runs: false, skipped: [],
  missing: [], parameters: [], functions: [], ...over,
});

export const projectContents = (over: Partial<ProjectContents> = {}): ProjectContents => ({
  name: "Demo", counts: { dataset: 1 }, bytes: {}, files: [], parameters: [], requires: [], left_out: [], ...over,
});

/** The files among ``paths`` of a folder, as its listing gives them. */
export const filesIn = (folder: string, paths: string[], type: (path: string) => string) => paths
  .filter((path) => path.slice(0, path.lastIndexOf("\\")) === folder)
  .map((path) => ({ name: path.slice(path.lastIndexOf("\\") + 1), path, file_type: type(path), size: 512 }));
