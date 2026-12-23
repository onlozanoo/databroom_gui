/**
 * The workflow routes of the fake server. The graph check is a small stand-in for Core's: ports of the catalog below,
 * missing inputs, a taken input and cycles.
 */
import type { GraphIssue, Workflow, WorkflowCatalog, WorkflowDocument, WorkflowGraph } from "../api/workflows";
import type { ProjectState } from "../api/types";
import { NODE_PARAMS } from "./workflowOperations";

const port = (name: string, extra: Partial<{ variadic: boolean; min: number }> = {}) =>
  ({ name, type: "dataset", required: true, variadic: false, min: 1, ...extra });
const step = (name: string, inputs = [port("input")]) =>
  ({ name, inputs, outputs: [port("result")], params: NODE_PARAMS[name] ?? [] });

export const WORKFLOW_CATALOG: WorkflowCatalog = {
  port_types: [{ name: "dataset", accepts: ["dataset"] }],
  nodes: [
    { kind: "source", inputs: [], outputs: [port("dataset")] },
    {
      kind: "operation",
      operations: [
        step("filter_rows"), step("sort_rows"), step("drop_columns"), step("handle_missing"), step("rename_columns"),
      ],
    },
    {
      kind: "combine",
      operations: [step("join", [port("left"), port("right")]), step("concat", [port("inputs", { variadic: true, min: 2 })])],
    },
    { kind: "output", inputs: [port("input")], outputs: [] },
  ],
};

export function emptyWorkflow(id: string, name: string): WorkflowDocument {
  return {
    format: "databroom-workflow", version: 1, id, name, definition: { parameters: [], nodes: [], edges: [] },
    presentation: { positions: {} },
  };
}

function check(document: WorkflowDocument): WorkflowGraph {
  const { nodes, edges } = document.definition;
  const issues: GraphIssue[] = [];
  const issue = (code: string, node_id: string | null, edge_id: string | null = null) =>
    issues.push({ code: `workflow_${code}`, message: `${code} '${node_id}'`, node_id, edge_id });
  const inputs = (id: string) => {
    const node = nodes.find((item) => item.id === id)!;
    const kind = WORKFLOW_CATALOG.nodes.find((item) => item.kind === node.kind)!;
    return kind.operations?.find((item) => item.name === node.config.operation)?.inputs ?? kind.inputs ?? [];
  };
  for (const [index, edge] of edges.entries()) {
    const taken = edges.slice(0, index).some((other) => other.to.node === edge.to.node && other.to.port === edge.to.port);
    if (taken && !inputs(edge.to.node).find((item) => item.name === edge.to.port)?.variadic) {
      issue("port_in_use", edge.to.node, edge.id);
    }
  }
  for (const node of nodes) {
    // the one value Core is made to find wrong: an expression that ends in ">"
    const where = (node.config.kwargs as { where?: unknown } | undefined)?.where;
    if (typeof where === "string" && where.trim().endsWith(">")) {
      issues.push({
        code: "workflow_invalid_config",
        message: `Node '${node.id}': Invalid parameter 'where' for filter_rows: Syntax error in expression '${where}'`,
        node_id: node.id,
        edge_id: null,
      });
    }
    for (const item of inputs(node.id)) {
      if (edges.filter((edge) => edge.to.node === node.id && edge.to.port === item.name).length < item.min) {
        issue("missing_input", node.id);
      }
    }
    const reached = new Set<string>();
    const from = (id: string) => edges.filter((edge) => edge.from.node === id).forEach((edge) => {
      if (!reached.has(edge.to.node)) {
        reached.add(edge.to.node);
        from(edge.to.node);
      }
    });
    from(node.id);
    if (reached.has(node.id)) issue("cycle", node.id);
  }
  return { issues, ports: {} };
}

export interface FakeWorkflows {
  /** Documents by workflow id, listed in the project's manifest. */
  documents: Record<string, WorkflowDocument>;
  /** Answer the next changes of a workflow with this error code. */
  refuse: string | null;
  /** Workflow files written (full paths). */
  exported: string[];
  /** Files that can be imported: path -> document. */
  files: Record<string, WorkflowDocument>;
  /** The columns of each dataset; a step gives the columns of its first input. */
  columns: Record<string, string[]>;
}

export const noWorkflows = (): FakeWorkflows => ({
  documents: {}, refuse: null, exported: [], files: {}, columns: {},
});

interface Server {
  json: (body: unknown, status?: number) => Response;
  fail: (code: string, status?: number) => Response;
  project: () => ProjectState | null;
  /** The project with its workflows changed; marked unsaved. */
  list: (entries: NonNullable<ProjectState["manifest"]["workflows"]>) => ProjectState;
}

export function workflowRoutes(state: FakeWorkflows, server: Server) {
  let made = 0;
  const revisions: Record<string, number> = {};
  const stacks: Record<"undo" | "redo", Record<string, WorkflowDocument[]>> = { undo: {}, redo: {} };
  const entry = (id: string, name: string) => ({ id, name, path: `workflows/${id}.json`, updated_at: "2026-12-22T00:00:00Z" });
  const listed = () => server.project()?.manifest.workflows ?? [];
  const described = (id: string): Workflow => ({
    id, revision: `r${revisions[id] ?? 0}`, document: state.documents[id], graph: check(state.documents[id]),
    history: {
      undo: stacks.undo[id]?.length ?? 0,
      redo: stacks.redo[id]?.length ?? 0,
      undo_changes_results: changes(stacks.undo[id]?.at(-1), state.documents[id]),
      redo_changes_results: changes(stacks.redo[id]?.at(-1), state.documents[id]),
    },
  });
  const changes = (one: WorkflowDocument | undefined, other: WorkflowDocument) =>
    Boolean(one) && JSON.stringify(one!.definition) !== JSON.stringify(other.definition);
  const drawn = (document: WorkflowDocument) =>
    JSON.stringify({ ...document, presentation: { ...document.presentation, viewport: undefined } });
  const set = (id: string, document: WorkflowDocument) => {
    state.documents[id] = document;
    revisions[id] = (revisions[id] ?? 0) + 1;
    return server.json({ ...server.list(listed()), workflow: described(id) });
  };
  const add = (document: WorkflowDocument) => {
    state.documents[document.id] = document;
    const project = server.list([...listed(), entry(document.id, document.name)]);
    return server.json({ ...project, workflow: described(document.id) });
  };
  const columnsOf = (document: WorkflowDocument, id: string): string[] | null => {
    const node = document.definition.nodes.find((item) => item.id === id);
    if (node?.kind === "source") return state.columns[String(node.config.source)] ?? null;
    const edge = document.definition.edges.find((item) => item.to.node === id);
    return edge ? columnsOf(document, edge.from.node) : null;
  };
  const nodeInputs = (document: WorkflowDocument, id: string) => ({
    inputs: document.definition.edges.filter((edge) => edge.to.node === id).map((edge) => ({
      port: edge.to.port,
      node: edge.from.node,
      columns: columnsOf(document, edge.from.node)?.map((name) => ({ name, dtype: "object" })) ?? null,
    })),
    problem: null,
  });
  return (method: string, path: string, body: Record<string, any>): Response | null => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (path === "/api/workflow-catalog") return server.json(WORKFLOW_CATALOG);
    if (path === "/api/workflows/check") return server.json(check(body.document));
    if (path === "/api/workflows" && method === "POST") return add(emptyWorkflow(`wf_${++made}`, body.name));
    if (path === "/api/workflows/import") {
      return state.files[body.path] ? add(state.files[body.path]) : server.fail("not_found", 404);
    }
    const asked = path.match(/^\/api\/workflows\/([^/]+)\/nodes\/([^/]+)\/inputs$/);
    if (asked) return server.json(nodeInputs(state.documents[asked[1]], asked[2]));
    const route = path.match(/^\/api\/workflows\/([^/]+)(?:\/(export|undo|redo))?$/);
    if (!route) return null;
    const id = route[1];
    if (!state.documents[id]) return server.fail("workflow_not_found", 404);
    if (route[2] === "undo" || route[2] === "redo") {
      const way = route[2];
      if (state.refuse) return server.fail(state.refuse, 409);
      if (body.revision !== described(id).revision) return server.fail("revision_conflict", 409);
      const document = stacks[way][id]?.pop();
      if (!document) return server.fail(`nothing_to_${way}`, 409);
      (stacks[way === "undo" ? "redo" : "undo"][id] ??= []).push(state.documents[id]);
      return set(id, document);
    }
    if (route[2]) {
      const target = `${body.folder}\\${body.name}.json`;
      if (state.exported.includes(target) && !body.overwrite) return server.fail("file_exists", 409);
      state.exported.push(target);
      return server.json({ written: target });
    }
    if (method === "DELETE") {
      delete state.documents[id];
      return server.json(server.list(listed().filter((item) => item.id !== id)));
    }
    if (method === "PUT") {
      if (state.refuse) return server.fail(state.refuse, 409);
      if (body.revision !== described(id).revision) return server.fail("revision_conflict", 409);
      if (drawn(body.document) !== drawn(state.documents[id])) {
        (stacks.undo[id] ??= []).push(state.documents[id]);
        stacks.redo[id] = [];
      }
      return set(id, body.document);
    }
    return server.json(described(id));
  };
}
