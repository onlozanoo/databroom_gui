import { vi } from "vitest";

import type { FolderListing, ProjectState, RecentProject } from "../api/types";

export const HEALTH = { status: "ok", gui_version: "0.1.0.dev0", core_version: "0.6.0", languages: { en: "English", es: "Español" } };
export const OPERATIONS = [
  { name: "drop_columns", category: "selection", category_label: "Selección", summary: "Elimina columnas.", params: [] },
  { name: "fill_nulls", category: "cleaning", category_label: "Limpieza", summary: "Rellena nulos.", params: [] },
];

export function makeProject(name: string, extra: Partial<ProjectState> = {}): ProjectState {
  return {
    path: `C:\\Docs\\Databroom\\${name}`,
    temporary: false,
    dirty: false,
    summary: { id: "p1", name, datasets: 0, pipelines: 0, updated_at: null },
    manifest: {
      format: "databroom-project", version: 1, id: "p1", name,
      datasets: [], pipelines: [], scripts: [], snapshots: [], ui: { active_module: "data-cleaning" },
    },
    ...extra,
  };
}

function listing(path: string, entries: FolderListing["entries"] = []): FolderListing {
  return {
    path, parent: "C:\\Docs", is_project: false, entries, truncated: false, roots: ["C:\\"],
    shortcuts: [{ id: "home", path: "C:\\Users\\me" }], default_projects_dir: "C:\\Docs\\Databroom",
  };
}

interface FakeState {
  project: ProjectState | null;
  recent: RecentProject[];
  folders: Record<string, FolderListing>;
  calls: { method: string; url: string; body: unknown }[];
}

/** In-memory stand-in for the FastAPI backend, installed as global fetch. */
export function installFakeApi(initial: Partial<FakeState> = {}) {
  const state: FakeState = {
    project: null,
    recent: [],
    folders: {
      default: listing("C:\\Docs\\Databroom", [
        { name: "Ventas", path: "C:\\Docs\\Databroom\\Ventas", is_project: true },
        { name: "Otros", path: "C:\\Docs\\Databroom\\Otros", is_project: false },
      ]),
    },
    calls: [],
    ...initial,
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fail = (code: string, status = 400) => json({ detail: { code, message: code, path: null } }, status);

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      const [path, query] = input.split("?");
      state.calls.push({ method, url: input, body });
      if (method !== "GET" && (init?.headers as Record<string, string>)?.["X-Databroom-Client"] !== "1") {
        return fail("forbidden_client", 403);
      }
      const guard = () => state.project?.dirty && !body?.discard;
      switch (`${method} ${path}`) {
        case "GET /api/health":
          return json(HEALTH);
        case "GET /api/operations":
          return json(OPERATIONS);
        case "GET /api/project":
          return json(state.project);
        case "GET /api/projects/recent":
          return json(state.recent);
        case "GET /api/fs/folders": {
          const requested = new URLSearchParams(query ?? "").get("path");
          return json(requested ? (state.folders[requested] ?? listing(requested)) : state.folders.default);
        }
        case "POST /api/projects":
          if (guard()) return fail("unsaved_changes", 409);
          if (body.name.includes("/")) return fail("invalid_name");
          state.project = makeProject(body.name, { path: `${body.parent}\\${body.name}` });
          return json(state.project);
        case "POST /api/projects/open":
          if (guard()) return fail("unsaved_changes", 409);
          state.project = makeProject(body.path.split("\\").pop(), { path: body.path });
          return json(state.project);
        case "POST /api/projects/quick-session":
          if (guard()) return fail("unsaved_changes", 409);
          state.project = makeProject("Quick session", { temporary: true, path: "C:\\Temp\\databroom-session-1" });
          return json(state.project);
        case "PATCH /api/project":
          state.project = { ...state.project!, dirty: true, summary: { ...state.project!.summary, name: body.name } };
          return json(state.project);
        case "POST /api/project/save":
          state.project = { ...state.project!, dirty: false };
          return json(state.project);
        default:
          return json(null, 404);
      }
    }),
  );
  return state;
}
