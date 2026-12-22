import { useQuery } from "@tanstack/react-query";

import { getJson, sendJson } from "./client";
import { useProjectMutation, workflowsKey } from "./projects";
import type { ProjectState } from "./types";

/** A Core ``databroom-workflow`` document. Keys this version does not know are kept as they are. */
export interface WorkflowDocument {
  format: "databroom-workflow";
  version: number;
  id: string;
  name: string;
  definition: { nodes: WorkflowNode[]; edges: WorkflowEdge[]; [key: string]: unknown };
  presentation?: {
    positions?: Record<string, { x: number; y: number }>;
    viewport?: { x: number; y: number; zoom: number };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface WorkflowNode {
  id: string;
  kind: string;
  config: Record<string, unknown>;
  [key: string]: unknown;
}

export interface WorkflowEdge {
  id: string;
  from: { node: string; port: string };
  to: { node: string; port: string };
  /** Position among the connections into a variadic input. */
  order?: number;
  [key: string]: unknown;
}

export interface PortSpec {
  name: string;
  type: string;
  required: boolean;
  variadic: boolean;
  min: number;
}

export interface NodePorts {
  inputs: PortSpec[];
  outputs: PortSpec[];
}

/** A problem of the graph, as Core says it: ``code`` is ``workflow_<code>``. */
export interface GraphIssue {
  code: string;
  message: string;
  node_id: string | null;
  edge_id: string | null;
}

export interface WorkflowGraph {
  issues: GraphIssue[];
  /** Of each node whose configuration says them. */
  ports: Record<string, NodePorts>;
}

export interface Workflow {
  id: string;
  /** Of the document: an edit of an older one is refused. */
  revision: string;
  document: WorkflowDocument;
  graph: WorkflowGraph;
}

export interface WorkflowCatalog {
  port_types: { name: string; accepts: string[] }[];
  /** Node kinds: those that run an operation list their ``operations``; the others give their ports. */
  nodes: {
    kind: string;
    operations?: ({ name: string } & NodePorts)[];
    inputs?: PortSpec[];
    outputs?: PortSpec[];
  }[];
}

/** The answer of a change to the project's workflows: the project state with the workflow. */
type WithWorkflow = ProjectState & { workflow: Workflow };

export const workflowKey = (project: string, id: string) => [...workflowsKey, project, id] as const;

export const fetchWorkflow = (id: string) => getJson<Workflow>(`/workflows/${encodeURIComponent(id)}`);

export function useWorkflow(project: string, id: string | null) {
  return useQuery({
    queryKey: workflowKey(project, id ?? ""),
    queryFn: () => fetchWorkflow(id!),
    enabled: id !== null,
    retry: false,
  });
}

export function useWorkflowCatalog() {
  return useQuery({
    queryKey: ["workflow-catalog"],
    queryFn: () => getJson<WorkflowCatalog>("/workflow-catalog"),
    staleTime: Infinity,
  });
}

/** The problems and ports of a document that is being edited, without saving it. */
export const checkWorkflow = (document: WorkflowDocument) =>
  sendJson<WorkflowGraph>("POST", "/workflows/check", { document });

export const putWorkflow = (id: string, document: WorkflowDocument, revision: string) =>
  sendJson<WithWorkflow>("PUT", `/workflows/${encodeURIComponent(id)}`, { document, revision });

export const useCreateWorkflow = () =>
  useProjectMutation((v: { name: string }) => sendJson<WithWorkflow>("POST", "/workflows", v));
/** Copy a workflow file into the project; nothing in it is run. */
export const useImportWorkflow = () =>
  useProjectMutation((v: { path: string }) => sendJson<WithWorkflow>("POST", "/workflows/import", v));
export const useRemoveWorkflow = () =>
  useProjectMutation((v: { id: string }) =>
    sendJson<ProjectState>("DELETE", `/workflows/${encodeURIComponent(v.id)}`),
  );
export const exportWorkflow = (v: { id: string; folder: string; name: string; overwrite: boolean }) =>
  sendJson<{ written: string }>("POST", `/workflows/${encodeURIComponent(v.id)}/export`, {
    folder: v.folder,
    name: v.name,
    overwrite: v.overwrite,
  });
