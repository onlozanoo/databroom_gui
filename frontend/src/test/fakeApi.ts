import { vi } from "vitest";

import type { TaskSummary } from "../api/client";
import type { Parameter } from "../api/parameters";
import type { CacheUsage, Resources } from "../api/resources";
import { filesIn, projectContents, receivedProject } from "./fakeBundles";
import { ownRoutes, readSource, type FakeOwn } from "./fakeOwn";
import { noWorkflows, workflowRoutes, type FakeWorkflows } from "./fakeWorkflows";
import { OPERATIONS } from "./operations";
import type {
  CodeLanguage, CodeLanguageId, EditorBackup, RunInfo,
  DatasetPreview, DatasetProfile, FolderListing, FullRun, ProjectState, RecentProject, RecoverableProject, RowCount, SnapshotStatus, StepIssue,
  Operation,
} from "../api/types";

type Steps = ProjectState["manifest"]["datasets"][0]["steps"];

export const CODE_LANGUAGES: CodeLanguage[] = [
  { id: "broom", label: "Python (Databroom)", extension: ".py", notebook: true, runnable: true },
  { id: "pandas", label: "Python (pandas)", extension: ".py", notebook: true, runnable: true },
  { id: "polars", label: "Python (polars)", extension: ".py", notebook: true, runnable: true },
  { id: "r", label: "R (tidyverse)", extension: ".R", notebook: true, runnable: true },
  { id: "tsql", label: "SQL Server (T-SQL)", extension: ".sql", notebook: false, runnable: false },
];

export const HEALTH = { status: "ok", gui_version: "0.1.0.dev0", core_version: "0.6.0", languages: { en: "English", es: "Español" } };

export function makeProject(name: string, extra: Partial<ProjectState> = {}): ProjectState {
  return {
    path: `C:\\Docs\\Databroom\\${name}`,
    temporary: false,
    dirty: false,
    summary: { id: "p1", name, datasets: 0, pipelines: 0, updated_at: null },
    manifest: {
      format: "databroom-project", version: 1, id: "p1", name,
      sources: {}, datasets: [], pipelines: [], scripts: [], snapshots: [], ui: { active_module: "data-cleaning" },
    },
    ...extra,
  };
}

/** A project holding one dataset ("ventas", linked to C:\Data\ventas.csv) with the given steps. */
export function makeProjectWithDataset(name: string, steps: ProjectState["manifest"]["datasets"][0]["steps"] = []) {
  const project = makeProject(name);
  project.manifest.sources = { ventas: { path: "C:\\Data\\ventas.csv", storage: "linked", file_type: "csv" } };
  project.manifest.datasets = [{ id: "ds_1", name: "ventas", source: "ventas", steps }];
  project.manifest.ui.active_dataset = "ds_1";
  project.summary.datasets = 1;
  return project;
}

/** 12 480 rows read with polars; the table receives the first two. */
export function makePreview(datasetId: string, columns = ["order_id", "amount"]): DatasetPreview {
  return {
    dataset_id: datasetId, engine: "polars", total_rows: 12480, total_columns: columns.length, shown_rows: 2,
    columns: columns.map((column, index) => ({ name: column, dtype: index ? "Float64" : "Int64", missing: index * 3 })),
    rows: [[1, 125000.5], [2, null]].map((row) => row.slice(0, columns.length)),
  };
}

/** Core's profile of ``preview``: numbers in the first two columns, and a text column after them. */
export function makeProfile(preview: DatasetPreview, rows: number, shown: Partial<DatasetProfile> = {}): DatasetProfile {
  const numeric = { category: "integer", min: 1, max: 12480, mean: 6240.5, top: [] } as const;
  const text = {
    category: "text", min: null, max: null, mean: null,
    top: [{ value: "Bogotá", count: 9000 }, { value: "", count: 12 }],
  } as const;
  return {
    dataset_id: preview.dataset_id, at: null, steps: 0, engine: preview.engine, rows,
    total_columns: preview.columns.length, missing: 3, missing_percent: 0.012, duplicate_rows: 7,
    memory_bytes: 2.5 * 1024 * 1024,
    columns: preview.columns.map((column, index) => ({
      ...column, missing_percent: (column.missing / rows) * 100, unique: index ? 40 : rows,
      ...(index < 2 ? { ...numeric, top: [] } : { ...text, top: text.top.map((item) => ({ ...item })) }),
    })),
    ...shown,
  };
}

function listing(path: string, entries: FolderListing["entries"] = [], files: FolderListing["files"] = []): FolderListing {
  return {
    path, parent: "C:\\Docs", is_project: false, entries, files, truncated: false, roots: ["C:\\"],
    shortcuts: [{ id: "home", path: "C:\\Users\\me" }], default_projects_dir: "C:\\Docs\\Databroom",
  };
}

export interface FakeFile {
  relative_path: string;
  file_type: string;
  sep?: string;
}

interface FakeState {
  project: ProjectState | null;
  /** The general limits of the workflows, and what the open project keeps. */
  resources: Resources;
  /** The parameters of this computer. */
  parameters: Parameter[];
  cacheUsage: CacheUsage;
  /** Preview per dataset id; a missing one answers like a moved source file. */
  previews: Record<string, DatasetPreview>;
  recent: RecentProject[];
  recoverable: RecoverableProject[];
  /** The example project of the guide of any module; null: there is none. */
  example: ProjectState | null;
  folders: Record<string, FolderListing>;
  calls: { method: string; url: string; body: unknown }[];
  workflows: FakeWorkflows;
  /** Earlier / undone step lists per dataset id (any history change can be undone). */
  undo: Record<string, Steps[]>;
  redo: Record<string, Steps[]>;
  /** Failing step per dataset id (Core reports it when the history runs). */
  issues: Record<string, StepIssue | null>;
  rowsToCheck: Record<string, string[]>;
  nextStep: number;
  /** Pipeline and data files written so far (full paths). */
  written: string[];
  /** Per snapshot id, like ``ProjectState.snapshots``; ``snapshotUndo``: updates that can be undone. */
  snapshots: Record<string, SnapshotStatus>;
  snapshotUndo: Record<string, number>;
  /** Text of the script files written (full path -> code). */
  scriptFiles: Record<string, string>;
  /** Script runs, oldest first; tests move them along (status, output) by hand. */
  runs: RunInfo[];
  /** Long requests the server runs as tasks; tests move them along by hand (the fake answers its own at once). */
  tasks: TaskSummary[];
  /** Trusted content per script path (the backend keeps it on the user's computer). */
  trusted: Record<string, string>;
  /** Operations of each project pipeline file (pipeline id -> functions); by default clean_columns, then
   *  remove_empty_rows as many times as the entry's step count asks. */
  pipelineSteps: Record<string, string[]>;
  /** Description of each of those steps. */
  pipelineComments: Record<string, (string | undefined)[]>;
  /** Data files of a folder and its subfolders, per folder path (``GET /fs/data-files``); ``sep``: the separator in
   *  a delimited text file. */
  folderFiles: Record<string, FakeFile[]>;
  /** Paths that cannot be imported: the message of the error. */
  importErrors: Record<string, string>;
  /** Importing a file waits for it, like a large one. */
  importing?: Promise<void>;
  /** Rows per file path, or ``path|sheet`` (12 480 by default). Samples are in ``project.samples``. */
  rowCounts: Record<string, RowCount>;
  /** Counting the rows of a file to import waits for it. */
  counting?: Promise<void>;
  /** What the steps of a sampled dataset give on every row, per dataset id. */
  fullRuns: Record<string, FullRun>;
  /** Processing every row waits for it. */
  processing: Promise<void> | null;
  /** The user's own operations. */
  own: FakeOwn;
  /** The catalog of operations. */
  operations: Operation[];
}

/** In-memory stand-in for the FastAPI backend, installed as global fetch. */
export function installFakeApi(initial: Partial<FakeState> = {}) {
  const state: FakeState = {
    operations: OPERATIONS,
    project: null,
    previews: {},
    recent: [],
    recoverable: [],
    example: null,
    folders: {
      default: listing("C:\\Docs\\Databroom", [
        { name: "Ventas", path: "C:\\Docs\\Databroom\\Ventas", is_project: true },
        { name: "Otros", path: "C:\\Docs\\Databroom\\Otros", is_project: false },
        { name: "Data", path: "C:\\Data", is_project: false },
      ]),
      "C:\\Data": listing("C:\\Data", [], [
        { name: "ventas.csv", path: "C:\\Data\\ventas.csv", file_type: "csv", size: 2048 },
        { name: "libro.xlsx", path: "C:\\Data\\libro.xlsx", file_type: "excel", size: 4096 },
        { name: "modelo.pkl", path: "C:\\Data\\modelo.pkl", file_type: "pickle", size: 1024 },
      ]),
    },
    calls: [],
    undo: {},
    redo: {},
    issues: {},
    rowsToCheck: {},
    nextStep: 100,
    written: [],
    snapshots: {},
    snapshotUndo: {},
    scriptFiles: {},
    runs: [],
    tasks: [],
    trusted: {},
    pipelineSteps: {},
    pipelineComments: {},
    folderFiles: {},
    importErrors: {},
    rowCounts: {},
    fullRuns: {},
    processing: null,
    own: { project: {}, library: {}, trusted: new Set(), runs: [], running: null },
    workflows: noWorkflows(),
    resources: { memory_mb: 512, disk_mb: 2048, parallel: 2 },
    parameters: [],
    cacheUsage: { memory_bytes: 0, disk: { results: 0, bytes: 0 } },
    ...initial,
  };
  const counts = (stacks: Record<string, Steps[]>) =>
    Object.fromEntries(Object.entries(stacks).filter(([, lists]) => lists.length).map(([key, lists]) => [key, lists.length]));
  const redoCounts = () => counts(state.redo);
  const copySteps = (steps: Steps): Steps => steps.map((step) => ({ ...step, kwargs: { ...step.kwargs } }));
  /** A history change: the previous steps can be undone, and what was undone is dropped. */
  const remember = (id: string, steps: Steps) => {
    (state.undo[id] ??= []).push(copySteps(steps));
    state.redo[id] = [];
  };
  const changed = () => {
    state.project = {
      ...state.project!, dirty: true, undo: counts(state.undo), redo: redoCounts(), issues: { ...state.issues },
      rows_to_check: { ...state.rowsToCheck },
      snapshots: { ...state.snapshots }, snapshot_undo: { ...state.snapshotUndo },
      // the result on every row was of the steps before the change
      samples: Object.fromEntries(
        Object.entries(state.project!.samples ?? {}).map(([key, sample]) => [key, { ...sample, full: null }]),
      ),
    };
    return json(state.project);
  };
  /** Run a sampled dataset on every row: its status with the result (null when it is not a sample). */
  const processAll = (id: string) => {
    const sample = state.project!.samples?.[id];
    if (!sample) return null;
    const full = state.fullRuns[id] ?? { rows: 5_000_000, columns: 2, source_rows: 5_000_000, issue: null };
    const status = { ...sample, full };
    state.project = { ...state.project!, samples: { ...state.project!.samples, [id]: status } };
    return status;
  };
  /** Like the backend: a dataset id in join / concat becomes the alias of a snapshot of its current state. */
  const takeSnapshots = (datasetId: string, kwargs: Record<string, unknown>) => {
    const manifest = state.project!.manifest;
    const resolve = (value: unknown) => {
      const origin = manifest.datasets.find((item) => item.id === value);
      if (!origin) return value;
      const existing = manifest.snapshots.find((entry) => entry.origin.dataset === origin.id);
      if (existing) {
        state.snapshots[existing.id] = { ...state.snapshots[existing.id], used_by: [datasetId] };
        return existing.alias;
      }
      const preview = state.previews[origin.id];
      const id = `sn_${manifest.snapshots.length + 1}`;
      const alias = origin.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      manifest.snapshots.push({
        id, alias, name: origin.name, path: `snapshots/${alias}_1.parquet`, sha256: "f".repeat(64),
        rows: preview?.total_rows ?? 0, columns: preview?.columns.length ?? 0,
        schema: (preview?.columns ?? []).map((column) => ({ name: column.name, dtype: column.dtype })),
        origin: { dataset: origin.id, name: origin.name, state: "s1" },
      });
      state.snapshots[id] = { used_by: [datasetId], origin_missing: false, outdated: false, file_missing: false, error: null };
      return alias;
    };
    for (const key of ["other", "others"]) {
      const value = kwargs[key];
      if (value !== undefined) kwargs[key] = Array.isArray(value) ? value.map(resolve) : resolve(value);
    }
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fail = (code: string, status = 400, details: unknown = null) =>
    json({ detail: { code, message: code, path: null, details } }, status);
  const own = ownRoutes(state.own, {
    json, fail, changed,
    remember: (id) => remember(id, state.project!.manifest.datasets.find((item) => item.id === id)!.steps),
    project: () => state.project,
    issues: () => state.issues,
    setIssue: (id, issue) => { state.issues[id] = issue; },
  });

  const workflows = workflowRoutes(state.workflows, {
    json, fail,
    project: () => state.project,
    parameters: () => [
      (state.project?.manifest.settings as { parameters?: Parameter[] } | undefined)?.parameters ?? [], state.parameters,
    ],
    untrusted: (text) => {
      const read = readSource(text);
      return read && !state.own.trusted.has(read.sha256) ? { name: read.name, source: text, sha256: read.sha256 } : null;
    },
    operation: (name, type, scope) => {
      const files = type === "macro" ? state.own.macros! : state.own;
      const found = files[scope][name];
      if (found === undefined) return null;
      const copied = scope === "library" && files.project[name] === undefined;
      if (copied) (files.project as Record<string, unknown>)[name] = found;
      if (copied) state.project = { ...state.project!, dirty: true };
      const read = typeof found === "string" ? readSource(found)! : found;
      return {
        title: read.title || read.name, state: copied ? state.project : null,
        config: typeof found === "string"
          ? { operation: "custom_function", kwargs: { name, source: found, params: {} } }
          : { operation: "macro", kwargs: { definition: found, params: {} } },
      };
    },
    list: (entries) => {
      state.project = { ...state.project!, dirty: true, manifest: { ...state.project!.manifest, workflows: entries } };
      return state.project;
    },
    language: (id) => CODE_LANGUAGES.find((item) => item.id === id)!,
    writeNotebook: (body, text) => {
      const target = `${body.folder ?? `${state.project!.path}\\scripts`}\\${body.name}.ipynb`;
      if (target in state.scriptFiles && !body.overwrite) {
        return json({ detail: { code: "file_exists", message: "exists", path: target } }, 409);
      }
      state.scriptFiles[target] = text;
      return json({ written: target });
    },
    addDataset: (name, source) => {
      const { manifest } = state.project!;
      const id = `ds_new${manifest.datasets.length}`;
      const dataset = { id, name, source: id, steps: [] };
      state.previews[id] = makePreview(id);
      state.project = {
        ...state.project!, dirty: true,
        manifest: { ...manifest, sources: { ...manifest.sources, [id]: source }, datasets: [...manifest.datasets, dataset] },
      };
      return dataset;
    },
  });

  /** The datasets linked to a workflow, up to date unless the test says something else. */
  const links = () => Object.fromEntries((state.project?.manifest.datasets ?? []).flatMap(({ id, source }) => {
    const link = state.project!.manifest.sources[source ?? ""]?.published;
    return link ? [[id, {
      workflow: link.workflow, node: link.node, label: null, outdated: false, missing: null, before: [], cycle: false,
      ...state.workflows.links[id],
    }]] : [];
  }));
  /** Update a linked dataset, or unlink it. */
  const changeLink = (id: string, unlink: boolean) => {
    const { refuseDatasets: refused } = state.workflows;
    if (refused) return fail(refused.code, refused.status, refused.details);
    const { manifest } = state.project!;
    const source = manifest.datasets.find((item) => item.id === id)!.source!;
    const { published, ...rest } = manifest.sources[source];
    const changed = Boolean(state.workflows.links[id]?.outdated);
    state.workflows.links[id] = { ...state.workflows.links[id], outdated: false };
    const now = { ...published!, published_at: "2026-12-23T11:00:00+00:00" };
    state.project = {
      ...state.project!, dirty: true,
      manifest: { ...manifest, sources: { ...manifest.sources, [source]: unlink ? rest : { ...rest, published: now } } },
    };
    return json(unlink ? state.project : { ...state.project, refreshed: { changed } });
  };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      let body = init?.body ? JSON.parse(String(init.body)) : null;
      const [path, query] = input.split("?");
      state.calls.push({ method, url: input, body });
      if (method !== "GET" && (init?.headers as Record<string, string>)?.["X-Databroom-Client"] !== "1") {
        return fail("forbidden_client", 403);
      }
      const answer = path.startsWith("/api/custom") ? await own.handle(method, path, body, query) : null;
      if (answer) return answer;
      const workflow = path.startsWith("/api/workflow") ? workflows(method, path, body, query) : null;
      if (workflow) return workflow;
      const linked = path.match(/^\/api\/datasets\/([^/]+)\/(refresh|link)$/);
      if (linked) return changeLink(linked[1], linked[2] === "link");
      const guard = () => state.project?.dirty && !body?.discard;
      const manifest = state.project?.manifest;
      const datasetRoute = path.match(
        /^\/api\/datasets\/([^/]+)(\/preview|\/profile|\/code|\/notebook|\/steps|\/rows|\/preview-step|\/undo|\/redo|\/export|\/branch|\/copy|\/edit-cells|\/remove-rows|\/source-rows|\/source-file|\/source|\/parquet-copy|\/sample|\/process-all|\/retry|\/steps\/[^/]+(?:\/move)?)?$/,
      );
      if (datasetRoute && manifest && !["import", "import-preview", "count-rows", "separators"].includes(datasetRoute[1])) {
        const id = decodeURIComponent(datasetRoute[1]);
        const dataset = manifest.datasets.find((item) => item.id === id);
        if (!dataset) return fail("dataset_not_found", 404);
        const stepRoute = datasetRoute[2]?.match(/^\/steps\/([^/]+)(\/move)?$/);
        const route = stepRoute ? `${method} /steps/:id${stepRoute[2] ?? ""}` : `${method} ${datasetRoute[2] ?? ""}`;
        if (route === "GET /preview") {
          const preview = state.previews[id];
          if (!preview) {
            return json({ detail: { code: "source_missing", message: "missing", path: "C:\\Data\\moved.csv" } }, 409);
          }
          // an earlier state (?at=k) has 1 000 more rows per step not included
          const at = new URLSearchParams(query ?? "").get("at");
          const steps = dataset.steps.length;
          const issue = state.issues[id] ?? null;
          if (at !== null && Number(at) < steps) {
            const total = preview.total_rows + (steps - Number(at)) * 1000;
            return json({ ...preview, total_rows: total, at: Number(at), steps, issue: issue && issue.index < Number(at) ? issue : null });
          }
          return json({ ...preview, at: null, steps, issue });
        }
        if (route === "GET /source-rows") {
          return json(state.rowCounts[manifest.sources[dataset.source!].path] ?? { rows: 12480, sample_rows: null });
        }
        if (route === "PUT /sample") {
          const { [id]: _, ...others } = state.project!.samples ?? {};
          const seed = body.take === "random" ? { seed: body.seed ?? 7 } : {};
          if (body.rows) dataset.sample = { rows: body.rows, take: body.take, ...seed };
          else delete dataset.sample;
          const samples = body.rows
            ? { ...others, [id]: { rows: body.rows, take: body.take, ...seed, editable: body.take === "first", full: null } }
            : others;
          state.previews[id] = { ...state.previews[id], total_rows: body.rows || 5_000_000 };
          state.project = { ...state.project!, dirty: true, samples };
          return json(state.project);
        }
        if (route === "PUT /source-file") {
          manifest.sources[dataset.source!] = { ...manifest.sources[dataset.source!], path: body.path };
          state.previews[id] = makePreview(id);
          state.project = { ...state.project!, dirty: true };
          return json(state.project);
        }
        if (route === "PUT /source") {
          // like the backend: the source's read options, rows and engine change; the steps are kept (undoable)
          const read = { ...(body.sep ? { sep: body.sep } : {}), ...(body.encoding ? { encoding: body.encoding } : {}),
                         ...(body.sheet ? { sheet_name: body.sheet } : {}) };
          manifest.sources[dataset.source!] = { ...manifest.sources[dataset.source!], read_options: read };
          if (body.engine && body.engine !== "auto") dataset.engine = body.engine;
          else delete dataset.engine;
          const { [id]: _, ...others } = state.project!.samples ?? {};
          const sample = body.sample?.rows ? body.sample : null;
          if (sample) dataset.sample = sample;
          else delete dataset.sample;
          state.project = { ...state.project!,
            samples: sample ? { ...others, [id]: { ...sample, editable: sample.take === "first", full: null } } : others };
          state.previews[id] = { ...state.previews[id], total_rows: sample?.rows || 12480 };
          remember(id, dataset.steps);
          return changed();
        }
        if (route === "POST /parquet-copy") {
          // like the backend: the source becomes a Parquet copy in the project read with polars (undoable)
          const { [id]: reason, ...others } = state.project!.fallbacks ?? {};
          if (!reason) return fail("no_fallback", 409);
          const entry = manifest.sources[dataset.source!];
          manifest.sources[dataset.source!] = { path: "datasets/ventas.parquet", storage: "copied", file_type: "parquet",
                                                converted_from: entry.path };
          dataset.engine = "polars";
          state.project = { ...state.project!, fallbacks: others };
          remember(id, dataset.steps);
          return changed();
        }
        if (route === "POST /retry") {
          state.issues[id] = null;
          return changed();
        }
        if (route === "POST /process-all") {
          await state.processing;
          processAll(id);
          return json(state.project);
        }
        if (route === "GET /profile") {
          // like the backend: every row of the state asked for (an earlier one has 1 000 more rows per step)
          const preview = state.previews[id];
          const at = new URLSearchParams(query ?? "").get("at");
          const viewing = at !== null && Number(at) < dataset.steps.length;
          const rows = preview.total_rows + (viewing ? (dataset.steps.length - Number(at)) * 1000 : 0);
          return json(makeProfile(preview, rows, { at: viewing ? Number(at) : null, steps: dataset.steps.length }));
        }
        if (route === "GET /code") {
          // like the backend: one line per enabled step before ``at``; T-SQL cannot express edit_cells
          const params = new URLSearchParams(query ?? "");
          const language = params.get("language") as CodeLanguageId;
          const found = CODE_LANGUAGES.find((item) => item.id === language);
          if (!found) return fail("invalid_language");
          const at = params.get("at") === null ? null : Number(params.get("at"));
          const until = Math.min(at ?? Infinity, state.issues[id]?.index ?? Infinity); // it stops before a failing step
          const ran = dataset.steps.slice(0, until).filter((step) => step.enabled);
          const problems = language === "tsql"
            ? ran.flatMap((step, index) => step.function === "edit_cells"
              ? [{ step: index + 1, operation: "edit_cells", reason: "cell edits need row positions" }] : [])
            : [];
          const comment = language === "tsql" ? "--" : "#";
          const code = ran.length
            ? [`${comment} Date: ${state.calls.length}`, `${comment} ${found.label}`, ...ran.map((step) => `df.${step.function}()${step.comment ? ` ${comment} ${step.comment.split("\n")[0]}` : ""}`)].join("\n") + "\n"
            : "";
          // step j of the ones that ran is on line 3 + j (after the two header lines)
          const spans = ran.map((step, j) => ({ index: dataset.steps.indexOf(step), first: 3 + j, last: 3 + j }));
          return json({
            dataset_id: id, at: at !== null && at < dataset.steps.length ? at : null, steps: dataset.steps.length,
            history_steps: ran.length, language, label: found.label, extension: found.extension, code, problems,
            notes: [], issue: state.issues[id] ?? null, spans, sample: ran.length ? processAll(id) : null,
          });
        }
        if (route === "POST /notebook") {
          // like the backend: an export to scripts/ (not listed) or another folder; T-SQL has none
          const found = CODE_LANGUAGES.find((item) => item.id === body.language);
          if (!found) return fail("invalid_language");
          if (!found.notebook) return fail("notebook_unavailable");
          const stem = String(body.name).replace(/\.ipynb$/, "");
          const target = `${body.folder ?? `${state.project!.path}\\scripts`}\\${stem}.ipynb`;
          if (target in state.scriptFiles && !body.overwrite) {
            return json({ detail: { code: "file_exists", message: "exists", path: target } }, 409);
          }
          state.scriptFiles[target] = JSON.stringify({ language: found.id, at: body.at ?? null });
          return json({ written: target });
        }
        if (route === "GET /rows") {
          const preview = state.previews[id];
          const params = new URLSearchParams(query ?? "");
          const offset = Math.min(Number(params.get("offset") ?? 0), preview.total_rows);
          const end = Math.min(offset + Number(params.get("limit") ?? 200), preview.total_rows);
          const rows = Array.from({ length: end - offset }, (_, i) =>
            [offset + i + 1, (offset + i + 1) * 10.5].slice(0, preview.columns.length),
          );
          return json({ dataset_id: id, total_rows: preview.total_rows, offset, rows });
        }
        if (route === "GET /copy") {
          // like the backend: values of the requested rectangle as tab-separated text (rows as in GET /rows)
          const preview = state.previews[id];
          const params = new URLSearchParams(query ?? "");
          const offset = Number(params.get("offset"));
          const end = Math.min(offset + Number(params.get("limit")), preview.total_rows);
          const positions = (params.get("columns") ?? "").split(",").map(Number);
          const lines = Array.from({ length: end - offset }, (_, i) =>
            positions.map((c) => String([offset + i + 1, (offset + i + 1) * 10.5][c] ?? "")).join("\t"),
          );
          if (params.get("header") === "true") lines.unshift(positions.map((c) => preview.columns[c].name).join("\t"));
          return json({ text: lines.join("\n"), rows: end - offset, columns: positions.length, offset, at: null });
        }
        if (route === "POST /preview-step") {
          // Core runs the step on the first 1 000 rows; values "fail" make it fail, sort_rows is not row-local
          const preview = state.previews[id];
          if (body.function === "custom_function") {
            const code = await own.stepCode(body.kwargs, true);
            if (typeof code !== "string") return code;
          }
          const mapping = (body.kwargs.mapping ?? {}) as Record<string, string>;
          if (Object.values(mapping).includes("fail")) {
            return json({ detail: { code: "preview_failed", message: "Core said no", path: null } }, 422);
          }
          if (state.issues[id] && (body.mode ?? "append") === "append") return fail("step_failing", 409);
          const sample = Math.min(1000, preview.total_rows);
          const rowLocal = !["sort_rows", "custom_function", "macro"].includes(body.function);
          const rows = Array.from({ length: 100 }, (_, i) => [i + 1, (i + 1) * 10.5].slice(0, preview.columns.length));
          const result = {
            dataset_id: id, function: body.function, total_rows: preview.total_rows, sample_rows: sample,
            sampled: sample < preview.total_rows, row_local: rowLocal, approximate: !rowLocal,
            result_rows: sample, result_columns: preview.columns.length,
            columns: preview.columns.map((column) => ({ ...column, name: mapping[column.name] ?? column.name })),
            rows, at: body.at ?? null, mode: body.mode ?? "append",
            dataset_sample: dataset.sample ?? null,
            inputs_sampled: [body.kwargs.other, ...(body.kwargs.others ?? [])].some((key) => state.project!.samples?.[key]),
          };
          if (body.mode === "edit" || body.mode === "insert") {
            // the steps from ``at`` on; a mapping value "breaks" makes the next one fail
            const at = body.at as number;
            const total = dataset.steps.length + (body.mode === "insert" ? 1 : 0);
            const breaks = Object.values(mapping).includes("breaks");
            const later = Array.from({ length: total - at }, (_, i) => {
              const index = at + i;
              const status = breaks && index === at + 1 ? "error" : breaks && index > at + 1 ? "not_run" : "ok";
              const step = body.mode === "insert" ? (index === at ? body : dataset.steps[index - 1]) : dataset.steps[index];
              return { index, function: index === at ? body.function : step?.function ?? null, status,
                message: status === "error" ? "Columns not found: ['amount']" : null, columns: null };
            });
            const firstError = later.find((check) => check.status === "error")?.index ?? null;
            return json({ ...result, later: { ok: firstError === null, first_error: firstError, total_rows: preview.total_rows,
              sample_rows: sample, sampled: sample < preview.total_rows, steps: later } });
          }
          return json(result);
        }
        if (route === "POST /steps") {
          const mapping = body.kwargs.mapping as Record<string, string> | undefined;
          if (mapping && Object.values(mapping).includes("fail")) {
            return json({ detail: { code: "operation_failed", message: "Core said no", path: null } }, 422);
          }
          const index = body.index ?? dataset.steps.length;
          if (state.issues[id] && index > state.issues[id]!.index) return fail("step_failing", 409);
          if (body.function === "join" && body.kwargs.other === id) return fail("invalid_input", 422);
          const kwargs = { ...body.kwargs }; // the recorded call keeps what the client sent
          if (body.function === "custom_function") {
            const code = await own.stepCode(kwargs);
            if (typeof code !== "string") return code;
            kwargs.source = code;
          }
          if (body.function === "macro") Object.assign(kwargs, { name: undefined }, own.stepMacro(kwargs));
          takeSnapshots(id, kwargs);
          remember(id, dataset.steps);
          if (body.replace) dataset.steps.splice(index);
          dataset.steps.splice(index, 0, { id: `st_${state.nextStep++}`, enabled: true, function: body.function, args: [], kwargs });
          if (mapping) {
            const preview = state.previews[id];
            preview.columns = preview.columns.map((column) => ({ ...column, name: mapping[column.name] ?? column.name }));
          }
          return changed();
        }
        if (route === "POST /edit-cells") {
          // like the backend: "bad" does not fit the column type; edits merge into a last edit made in the table
          if (state.issues[id]) return fail("step_failing", 409);
          if (body.text === "bad") {
            return json({ detail: { code: "invalid_value", message: "bad", path: null, details: {
              row: body.row, column: state.previews[id].columns[body.column].name, value: "bad",
              category: "integer", count: 3 } } }, 422);
          }
          if (body.text === "big") {
            return json({ detail: { code: "paste_out_of_bounds", message: "big", path: null, details: {
              rows: 3, columns: 2, available_rows: 1, available_columns: 2 } } }, 422);
          }
          const name = state.previews[id].columns[body.column].name;
          const cells = body.mode === "edit" ? 1 : (body.height ?? 1) * (body.width ?? 1);
          const edits = Array.from({ length: cells }, (_, i) => ({
            row: body.row + Math.floor(i / (body.width ?? 1)), column: name, old: null,
            new: body.mode === "clear" ? null : body.text,
          }));
          remember(id, dataset.steps);
          const last = dataset.steps[dataset.steps.length - 1];
          if (last?.function === "edit_cells" && last.source === "grid") {
            last.kwargs = { edits: [...(last.kwargs.edits as unknown[]), ...edits] };
          } else {
            dataset.steps.push({ id: `st_${state.nextStep++}`, enabled: true, function: "edit_cells", args: [],
              kwargs: { edits }, source: "grid" });
          }
          return changed();
        }
        if (route === "POST /remove-rows") {
          // like the backend: a removal joins the last one made in the table (here its positions stay as they came)
          if (state.issues[id]) return fail("step_failing", 409);
          const total = state.previews[id].total_rows;
          const ranges = body.rows as [number, number][];
          if (!ranges.length || ranges.some(([a, b]) => a > b || b >= total)) return fail("invalid_request", 422);
          const rows = ranges.map(([a, b]) => (a === b ? a : [a, b]));
          remember(id, dataset.steps);
          const last = dataset.steps[dataset.steps.length - 1];
          if (last?.function === "remove_rows" && last.source === "grid") {
            last.kwargs = { rows: [...(last.kwargs.rows as unknown[]), ...rows] };
          } else {
            dataset.steps.push({ id: `st_${state.nextStep++}`, enabled: true, function: "remove_rows", args: [],
              kwargs: { rows }, source: "grid", rows_state: "now" });
          }
          state.previews[id].total_rows -= ranges.reduce((sum, [a, b]) => sum + b - a + 1, 0);
          return changed();
        }
        if (route === "POST /branch") {
          // a new dataset with the same source and a copy of the first ``at`` steps (plus ``step``)
          if (body.at > dataset.steps.length) return fail("invalid_request", 422);
          const mapping = body.step?.kwargs?.mapping as Record<string, string> | undefined;
          if (mapping && Object.values(mapping).includes("fail")) {
            return json({ detail: { code: "operation_failed", message: "Core said no", path: null } }, 422);
          }
          const branchId = `ds_${manifest.datasets.length + 1}`;
          const steps = copySteps(dataset.steps.slice(0, body.at)).map((step) => ({ ...step, id: `st_${state.nextStep++}` }));
          if (body.step) {
            steps.push({ id: `st_${state.nextStep++}`, enabled: true, function: body.step.function, args: [], kwargs: body.step.kwargs });
          }
          manifest.datasets.splice(manifest.datasets.indexOf(dataset) + 1, 0, { id: branchId, name: body.name, source: dataset.source, steps });
          manifest.ui = { ...manifest.ui, active_dataset: branchId };
          state.previews[branchId] = { ...state.previews[id], dataset_id: branchId };
          state.issues[branchId] = null;
          return json({ ...JSON.parse(await changed().text()), dataset_id: branchId });
        }
        if (route === "POST /undo" || route === "POST /redo") {
          const [from, to] = route === "POST /undo" ? [state.undo, state.redo] : [state.redo, state.undo];
          const stack = (from[id] ??= []);
          let next: Steps;
          if (stack.length) next = stack.pop()!;
          else if (route === "POST /undo" && dataset.steps.length) next = copySteps(dataset.steps.slice(0, -1));
          else return fail(route === "POST /undo" ? "nothing_to_undo" : "nothing_to_redo", 409);
          (to[id] ??= []).push(copySteps(dataset.steps));
          dataset.steps = next;
          state.issues[id] = null;
          return changed();
        }
        if (stepRoute) {
          // edit / enable / move / remove one step (Core history); the fake keeps the data as it is
          const index = dataset.steps.findIndex((step) => step.id === decodeURIComponent(stepRoute[1]));
          if (index < 0) return fail("step_not_found", 404);
          const issue = state.issues[id];
          const steps = copySteps(dataset.steps);
          if (route === "PUT /steps/:id") {
            if (issue && index > issue.index) return fail("step_failing", 409);
            const mapping = (body.kwargs.mapping ?? {}) as Record<string, string>;
            if (Object.values(mapping).includes("fail")) {
              return json({ detail: { code: "operation_failed", message: "Core said no", path: null } }, 422);
            }
            const kwargs = { ...body.kwargs };
            if (body.function === "custom_function") {
              const code = await own.stepCode(kwargs);
              if (typeof code !== "string") return code;
              kwargs.source = code;
            }
            if (body.function === "macro") Object.assign(kwargs, { name: undefined }, own.stepMacro(kwargs));
            steps[index] = { ...steps[index], function: body.function, kwargs };
            state.issues[id] = Object.values(mapping).includes("breaks")
              ? { index: index + 1, function: steps[index + 1]?.function ?? "?", message: "Columns not found: ['amount']" }
              : issue && issue.index === index ? null : issue ?? null;
          } else if (route === "PATCH /steps/:id") {
            if (body.rows_checked) {
              state.rowsToCheck[id] = (state.rowsToCheck[id] ?? []).filter((step) => step !== steps[index].id);
              return changed(); // nothing to undo
            }
            if (body.comment !== undefined) steps[index] = { ...steps[index], comment: body.comment.trim() ? body.comment : undefined };
            if (body.enabled !== undefined) steps[index] = { ...steps[index], enabled: body.enabled };
            if (issue && issue.index === index && body.enabled === false) state.issues[id] = null;
          } else if (route === "POST /steps/:id/move") {
            if (body.to < 0 || body.to >= steps.length) return fail("invalid_step_edit", 422);
            steps.splice(body.to, 0, steps.splice(index, 1)[0]);
          } else if (route === "DELETE /steps/:id") {
            steps.splice(index, 1);
            if (issue && issue.index === index) state.issues[id] = null;
          }
          remember(id, dataset.steps);
          dataset.steps = steps;
          return changed();
        }
        if (route === "POST /export") {
          // Core writes <folder>\<name>.<format>; a source file is protected, an existing file needs overwrite
          const extension = { csv: ".csv", xlsx: ".xlsx", json: ".json", parquet: ".parquet" }[body.format as string];
          if (!extension) return fail("invalid_format", 422);
          const target = `${body.folder}\\${body.name}${extension}`;
          if (Object.values(manifest.sources).some((source) => source.path === target)) {
            return json({ detail: { code: "protected_file", message: "protected", path: target } }, 409);
          }
          if (state.written.includes(target) && !body.overwrite) {
            return json({ detail: { code: "file_exists", message: "exists", path: target } }, 409);
          }
          const sample = processAll(id);
          if (sample?.full.issue) {
            const { index, message } = sample.full.issue;
            return json({ detail: { code: "step_failing_full", message, path: null, details: {
              dataset: dataset.name, step: index + 1, message, dataset_id: id, sample } } }, 409);
          }
          if (!state.written.includes(target)) state.written.push(target);
          const preview = state.previews[id];
          const steps = dataset.steps.length;
          if (sample) {
            return json({ dataset_id: id, written: target, format: body.format, rows: sample.full.rows,
              columns: sample.full.columns, at: null, steps, sample });
          }
          const at = body.at ?? null;
          const viewing = at !== null && at < steps;
          const rows = preview.total_rows + (viewing ? (steps - at) * 1000 : 0);
          return json({ dataset_id: id, written: target, format: body.format, rows, columns: preview.columns.length,
            at: viewing ? at : null, steps });
        }
        if (route === "DELETE ") {
          manifest.datasets = manifest.datasets.filter((item) => item.id !== id);
          manifest.ui.active_dataset = manifest.datasets[0]?.id ?? null;
          state.project = { ...state.project!, dirty: true };
          return json(state.project);
        }
      }
      const runScript = path.match(/^\/api\/scripts\/([^/]+)\/run$/);
      if (runScript && manifest && method === "POST") {
        // like the backend: T-SQL cannot run; a script runs once its current text is trusted
        const entry = manifest.scripts.find((item) => item.id === decodeURIComponent(runScript[1]));
        if (!entry) return fail("script_not_found", 404);
        const file = `${state.project!.path}\\${entry.path.replace("/", "\\")}`;
        if (entry.path.endsWith(".sql")) return fail("not_runnable");
        if (state.runs.some((run) => run.script_id === entry.id && run.status === "running")) {
          return fail("already_running", 409);
        }
        const sha256 = `sha-${(state.scriptFiles[file] ?? "").length}-${entry.id}`;
        if (state.trusted[file] !== sha256) {
          if (body.trust_sha256 !== sha256) {
            return json({ detail: { code: "untrusted", message: "untrusted", path: file,
                                    details: { sha256, name: entry.path.split("/").pop() } } }, 409);
          }
          state.trusted[file] = sha256;
        }
        const run: RunInfo = {
          id: `run_${state.runs.length + 1}`, script_id: entry.id ?? "", name: entry.path.split("/").pop()!, path: file,
          log: `${state.project!.path}\\.databroom\\logs\\run_${state.runs.length + 1}.log`, status: "running",
          exit_code: null, started_at: "2026-12-19T00:00:00+00:00", ended_at: null, timeout: body.timeout_seconds ?? 600,
          elapsed: 0, output: "", truncated: false,
        };
        state.runs.push(run);
        return json(run);
      }
      const pipelineRoute = path.match(/^\/api\/pipelines\/([^/]+)\/(code|preview|notebook)$/);
      if (pipelineRoute && manifest) {
        // like the backend: the pipeline's steps run on the chosen dataset's source; nothing is saved
        const entry = manifest.pipelines.find((item) => item.id === decodeURIComponent(pipelineRoute[1]));
        if (!entry) return fail("pipeline_not_found", 404);
        const params = new URLSearchParams(query ?? "");
        const datasetId = pipelineRoute[2] === "notebook" ? body.dataset_id : params.get("dataset");
        const dataset = manifest.datasets.find((item) => item.id === datasetId);
        if (!dataset) return fail("dataset_not_found", 404);
        const functions = state.pipelineSteps[entry.id ?? ""] ??
          Array.from({ length: entry.steps ?? 2 }, (_, i) => (i ? "remove_empty_rows" : "clean_columns"));
        const rawAt = pipelineRoute[2] === "notebook" ? body.at ?? null : params.get("at");
        const at = rawAt === null || Number(rawAt) >= functions.length ? null : Number(rawAt);
        const ran = functions.slice(0, at ?? undefined);
        const shown = { pipeline_id: entry.id, dataset_id: dataset.id, at, steps: functions.length, issue: null };
        if (pipelineRoute[2] === "preview") {
          const preview = state.previews[dataset.id];
          return json({ ...preview, ...shown, total_rows: preview.total_rows - ran.length });
        }
        const language = (pipelineRoute[2] === "notebook" ? body.language : params.get("language")) as CodeLanguageId;
        const found = CODE_LANGUAGES.find((item) => item.id === language);
        if (!found) return fail("invalid_language");
        if (pipelineRoute[2] === "notebook") {
          if (!found.notebook) return fail("notebook_unavailable");
          const target = `${body.folder ?? `${state.project!.path}\\scripts`}\\${String(body.name).replace(/\.ipynb$/, "")}.ipynb`;
          state.scriptFiles[target] = JSON.stringify({ language, pipeline: entry.id, dataset: dataset.id, at });
          return json({ written: target });
        }
        const comment = language === "tsql" ? "--" : "#";
        const code = [`${comment} Date: ${state.calls.length}`, `${comment} ${found.label} · ${entry.name} @ ${dataset.name}`,
          ...ran.map((name) => `df.${name}()`)].join("\n") + "\n";
        return json({
          ...shown, history_steps: ran.length, language, label: found.label, extension: found.extension, code,
          problems: [], notes: [], spans: ran.map((_, j) => ({ index: j, first: 3 + j, last: 3 + j })),
          pipeline_steps: functions.map((name, i) => ({
            function: name, kwargs: {}, comment: state.pipelineComments[entry.id ?? ""]?.[i],
          })),
        });
      }
      const runRoute = path.match(/^\/api\/runs\/([^/]+)(\/cancel)?$/);
      if (runRoute) {
        const run = state.runs.find((item) => item.id === decodeURIComponent(runRoute[1]));
        if (!run) return fail("run_not_found", 404);
        if (runRoute[2] && run.status === "running") {
          Object.assign(run, { status: "cancelled", exit_code: 1, output: `${run.output}\n[databroom] Cancelled.\n` });
        }
        return json({ ...run });
      }
      if (method === "GET" && path === "/api/tasks") {
        return json(state.tasks);
      }
      const cancelRoute = method === "POST" && path.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
      if (cancelRoute) {
        const task = state.tasks.find((item) => item.id === decodeURIComponent(cancelRoute[1]));
        if (!task) return fail("task_not_found", 404);
        if (task.status === "running") task.status = "cancelling";
        return json({ ...task });
      }
      if (method === "GET" && path === "/api/runs") {
        return json([...state.runs].reverse().map((run) => ({ ...run, output: undefined, truncated: undefined })));
      }
      const scriptRoute = path.match(/^\/api\/scripts\/([^/]+)$/);
      if (scriptRoute && manifest) {
        const entry = manifest.scripts.find((item) => item.id === decodeURIComponent(scriptRoute[1]));
        if (!entry) return fail("script_not_found", 404);
        if (method === "DELETE") {
          manifest.scripts.splice(manifest.scripts.indexOf(entry), 1);
          return changed();
        }
        return json({ script: entry, code: state.scriptFiles[`${state.project!.path}\\${entry.path.replace("/", "\\")}`] ?? "" });
      }
      const snapshotRoute = path.match(/^\/api\/snapshots\/([^/]+)(\/update|\/revert)?$/);
      if (snapshotRoute && manifest) {
        const id = decodeURIComponent(snapshotRoute[1]);
        const entry = manifest.snapshots.find((item) => item.id === id);
        if (!entry) return fail("snapshot_not_found", 404);
        const status = state.snapshots[id];
        if (method === "DELETE") {
          if (status?.used_by.length) {
            const names = status.used_by.map((user) => manifest.datasets.find((item) => item.id === user)?.name ?? user);
            return json({ detail: { code: "snapshot_in_use", message: "in use", path: null,
              details: { datasets: names.join(", "), count: names.length } } }, 409);
          }
          manifest.snapshots.splice(manifest.snapshots.indexOf(entry), 1);
          delete state.snapshots[id];
          delete state.snapshotUndo[id];
        } else if (snapshotRoute[2] === "/update") {
          state.snapshots[id] = { ...status, outdated: false };
          state.snapshotUndo[id] = (state.snapshotUndo[id] ?? 0) + 1;
        } else {
          if (!state.snapshotUndo[id]) return fail("nothing_to_undo", 409);
          state.snapshotUndo[id] -= 1;
          if (!state.snapshotUndo[id]) delete state.snapshotUndo[id];
          state.snapshots[id] = { ...status, outdated: true };
        }
        return changed();
      }
      switch (`${method} ${path}`) {
        case "GET /api/code/languages":
          return json(CODE_LANGUAGES);
        case "POST /api/scripts": {
          const found = CODE_LANGUAGES.find((item) => item.id === body.language);
          if (!found) return fail("invalid_language");
          const stem = String(body.name).replace(new RegExp(`\\${found.extension}$`), "");
          const folder = body.folder ?? `${state.project!.path}\\scripts`;
          const target = `${folder}\\${stem}${found.extension}`;
          if (target in state.scriptFiles && !body.overwrite) {
            return json({ detail: { code: "file_exists", message: "exists", path: target } }, 409);
          }
          state.scriptFiles[target] = body.code;
          if (!body.folder) {
            const relative = `scripts/${stem}${found.extension}`;
            let entry = manifest!.scripts.find((item) => item.path === relative);
            if (!entry) {
              entry = { id: `sc_${manifest!.scripts.length + 1}`, name: stem, path: relative, dataset: body.dataset_id ?? null };
              manifest!.scripts.push(entry);
            }
            entry.language = found.id;
            changed();
          }
          return json({ ...state.project!, written: target });
        }
        case "GET /api/health":
          return json(HEALTH);
        case "GET /api/dataset-links":
          return json(links());
        case "GET /api/settings/resources":
          return json(state.resources);
        case "GET /api/settings/parameters":
          return json({ parameters: state.parameters });
        case "PUT /api/settings/parameters":
          state.parameters = body.parameters;
          return json({ parameters: state.parameters });
        case "PUT /api/settings/resources":
          state.resources = body;
          return json(state.resources);
        case "GET /api/workflow-cache":
          return json(state.cacheUsage);
        case "DELETE /api/workflow-cache":
          state.cacheUsage = { memory_bytes: 0, disk: { results: 0, bytes: 0 } };
          return json(state.cacheUsage);
        case "GET /api/operations":
          return json(state.operations);
        case "GET /api/project":
          // like the backend: failing steps of the datasets already built
          if (!state.project) return json(null);
          return json({
            ...state.project,
            ...(Object.keys(state.issues).length ? { issues: { ...state.issues } } : {}),
            ...(Object.keys(state.snapshots).length ? { snapshots: { ...state.snapshots } } : {}),
            ...(Object.keys(state.snapshotUndo).length ? { snapshot_undo: { ...state.snapshotUndo } } : {}),
          });
        case "GET /api/projects/recovery":
          return json(state.recoverable);
        case "POST /api/projects/recovery/discard":
          state.recoverable = state.recoverable.filter((item) => item.path !== body.path);
          return json(state.recoverable);
        case "GET /api/projects/recent":
          return json(state.recent);
        case "GET /api/fs/folders": {
          const params = new URLSearchParams(query ?? "");
          const requested = params.get("path");
          const found = requested ? (state.folders[requested] ?? listing(requested)) : state.folders.default;
          if (params.get("files") === "true" && params.get("kind") === "pipeline") {
            // pipeline files of C:\Data: limpieza.json works, malo.json fails at its second step
            const files = found.path === "C:\\Data"
              ? ["limpieza.json", "malo.json"].map((name) => ({ name, path: `C:\\Data\\${name}`, file_type: "pipeline", size: 512 }))
              : [];
            return json({ ...found, files });
          }
          if (params.get("files") === "true" && params.get("kind") === "workflow") {
            const type = (file: string) => (file.endsWith(".json") ? "workflow" : "bundle");
            return json({ ...found, files: filesIn(found.path, Object.keys(state.workflows.files), type) });
          }
          if (params.get("files") === "true" && params.get("kind") === "bundle") {
            return json({ ...found, files: filesIn(found.path, Object.keys(state.workflows.bundles.projects), () => "bundle") });
          }
          if (params.get("files") === "true" && params.get("kind") === "function") {
            const files = found.path === "C:\\Data"
              ? [{ name: "imported.py", path: "C:\\Data\\imported.py", file_type: "function", size: 300 }] : [];
            return json({ ...found, files });
          }
          return json(params.get("files") === "true" ? found : { ...found, files: [] });
        }
        case "GET /api/fs/data-files": {
          const params = new URLSearchParams(query ?? "");
          const root = params.get("path")!;
          const files = (state.folderFiles[root] ?? [])
            .filter((file) => params.get("recursive") === "true" || !file.relative_path.includes("/"))
            .map((file, i) => ({
              name: file.relative_path.split("/").pop()!, path: `${root}\\${file.relative_path.replaceAll("/", "\\")}`,
              relative_path: file.relative_path, file_type: file.file_type, size: 1024 * (i + 1), modified: 1_766_000_000,
            }));
          return json({ path: root, files, truncated: false, unreadable: [] });
        }
        case "POST /api/datasets/separators": {
          const separators: Record<string, unknown> = {};
          for (const [root, files] of Object.entries(state.folderFiles)) {
            for (const file of files) {
              const full = `${root}\\${file.relative_path.replaceAll("/", "\\")}`;
              if (body.paths.includes(full)) separators[full] = { separator: ",", detected: file.sep ?? null };
            }
          }
          return json({ separators });
        }
        case "POST /api/datasets/import-preview": {
          if (body.dataset_id) {
            const found = manifest?.datasets.find((item) => item.id === body.dataset_id);
            if (!found) return fail("dataset_not_found", 404);
            body = { ...body, path: manifest!.sources[found.source!].path }; // the call recorded stays as sent
          }
          // ventas.csv is separated by ";" (Core uses "," for .csv unless told); libro.xlsx has two sheets
          if (String(body.path).includes("malo")) {
            return json({ detail: { code: "load_failed", message: "Error tokenizing data", path: body.path } }, 422);
          }
          if (String(body.path).endsWith(".xlsx")) {
            const sheet = body.sheet ?? "Ventas";
            const columns = sheet === "Ventas" ? ["order_id", "amount"] : ["nota"];
            return json({ path: body.path, file_type: "excel", sheets: ["Ventas", "Notas"], sheet, columns,
              rows: sheet === "Ventas" ? [[1, 10.5], [2, null]] : [["revisar"]], shown_rows: sheet === "Ventas" ? 2 : 1, limit: 50 });
          }
          if (String(body.path).endsWith(".pkl")) {
            if (!body.trusted) return fail("untrusted_pickle", 409);
            await state.own.running;
            if (state.own.stopNext) {
              state.own.stopNext = false;
              return fail("function_cancelled", 409, { name: "modelo.pkl", seconds: 600 });
            }
            return json({ path: body.path, file_type: "pickle", as_text: ["mezcla"], columns: ["n", "mezcla", "clave"],
              rows: [[1, "2", "x"], [2, "dos", "y"]], shown_rows: 2, limit: 50 });
          }
          const sep = body.sep ?? ",";
          const split = sep === ";";
          return json({
            path: body.path, file_type: "csv", separator: sep, detected_separator: body.sep ? null : ";",
            encoding: body.encoding ?? null, limit: 50, shown_rows: 50,
            columns: split ? ["order_id", "amount"] : ["order_id;amount"],
            rows: Array.from({ length: 50 }, (_, i) => (split ? [i + 1, (i + 1) * 10.5] : [`${i + 1};${(i + 1) * 10.5}`])),
          });
        }
        case "POST /api/datasets/count-rows":
          if (body.dataset_id) {
            const found = manifest?.datasets.find((item) => item.id === body.dataset_id);
            if (!found) return fail("dataset_not_found", 404);
            body = { ...body, path: manifest!.sources[found.source!].path }; // the call recorded stays as sent
          }
          if (String(body.path).endsWith(".pkl") && !body.trusted) return fail("untrusted_pickle", 409);
          await state.counting;
          return json(state.rowCounts[`${body.path}|${body.sheet}`] ?? state.rowCounts[body.path] ?? { rows: 12480, sample_rows: null });
        case "POST /api/datasets/import": {
          await state.importing;
          if (state.importErrors[body.path]) {
            return json({ detail: { code: "load_failed", message: state.importErrors[body.path], path: body.path } }, 422);
          }
          const id = `ds_${manifest!.datasets.length + 1}`;
          const alias = `${body.name}_${id}`;
          const pickled = String(body.path).endsWith(".pkl");
          if (pickled && !body.trusted) return fail("untrusted_pickle", 409);
          manifest!.sources[alias] = pickled
            ? { path: "datasets/modelo.parquet", storage: "copied", file_type: "parquet", converted_from: body.path }
            : { path: body.path, storage: body.copy ? "copied" : "linked", file_type: "csv" };
          const engine = body.engine && body.engine !== "auto" ? { engine: body.engine } : {};
          manifest!.datasets.push({ id, name: body.name, source: alias, steps: [], ...engine });
          if (body.activate !== false) manifest!.ui.active_dataset = id;
          state.previews[id] = makePreview(id);
          const samples = { ...state.project!.samples };
          if (body.sample?.rows) {
            samples[id] = { ...body.sample, editable: body.sample.take === "first", full: null };
            state.previews[id].total_rows = body.sample.rows;
          }
          state.project = { ...state.project!, dirty: true, samples };
          return json(state.project);
        }
        case "POST /api/pipelines": {
          const dataset = manifest!.datasets.find((item) => item.id === body.dataset_id)!;
          const target = body.folder
            ? `${body.folder}\\${body.name}.json`
            : `${state.project!.path}\\pipelines\\${body.name}.json`;
          if (state.written.includes(target) && !body.overwrite) {
            return json({ detail: { code: "file_exists", message: "exists", path: target } }, 409);
          }
          state.written.push(target);
          if (!body.folder) {
            const relative = `pipelines/${body.name}.json`;
            const entry = manifest!.pipelines.find((item) => item.path === relative);
            if (entry) entry.steps = dataset.steps.length;
            else manifest!.pipelines.push({ id: `pl_${manifest!.pipelines.length + 1}`, name: body.name, path: relative, steps: dataset.steps.length });
            state.project = { ...state.project!, dirty: true };
          }
          const used = dataset.steps.filter((step) => step.enabled !== false);
          const aliases = used.filter((step) => step.function === "join").map((step) => String(step.kwargs.other));
          const edits = used.filter((step) => step.function === "edit_cells").length;
          const removals = used.filter((step) => step.function === "remove_rows").length;
          const warnings = [
            ...(aliases.length ? [{ code: "snapshots", aliases }] : []),
            ...(edits ? [{ code: "edit_cells", count: edits }] : []),
            ...(removals ? [{ code: "remove_rows", count: removals }] : []),
          ];
          return json({ ...state.project!, written: target, warnings });
        }
        case "POST /api/pipelines/apply": {
          const dataset = manifest!.datasets.find((item) => item.id === body.dataset_id)!;
          if (String(body.path ?? "").includes("malo")) {
            return json({ detail: { code: "pipeline_failed", message: "Step 2 (rename_columns): Columns not found: ['nope']", path: body.path } }, 422);
          }
          const entry = manifest!.pipelines.find((item) => item.id === body.pipeline_id);
          const count = entry?.steps ?? 2;
          for (let i = 0; i < count; i++) {
            dataset.steps.push({ id: `st_${state.nextStep++}`, enabled: true, function: i ? "remove_empty_rows" : "clean_columns", args: [], kwargs: {} });
          }
          state.redo[dataset.id] = [];
          state.project = { ...state.project!, dirty: true, redo: redoCounts() };
          return json(state.project);
        }
        case "POST /api/project/active-module":
          if (!/^[a-z][a-z0-9-]{0,39}$/.test(String(body.module_id))) return fail("invalid_module");
          manifest!.ui.active_module = body.module_id;
          if (body.view) manifest!.ui.active_view = body.view;
          state.project = { ...state.project! };
          return json(state.project);
        case "POST /api/project/active-dataset":
          manifest!.ui.active_dataset = body.dataset_id;
          state.project = { ...state.project! };
          return json(state.project);
        case "GET /api/project/bundle":
          return json(projectContents(state.workflows.bundles.project));
        case "POST /api/project/bundle":
          return json({
            written: `${body.folder}\\${body.name}.broomflow`, bytes: 4096, requires: state.workflows.bundles.requires,
            left_out: state.workflows.bundles.project.left_out ?? [],
          });
        case "POST /api/projects/bundle": {
          const found = state.workflows.bundles.projects[body.path];
          return typeof found === "string" ? fail(found, 422) : json(receivedProject(found));
        }
        case "POST /api/projects/example":
          if (guard()) return fail("unsaved_changes", 409);
          if (!state.example) return fail("example_not_found", 404);
          state.project = state.example;
          return json(state.project);
        case "POST /api/projects/import":
          if (guard()) return fail("unsaved_changes", 409);
          state.project = makeProject(body.name, { path: `${body.parent}\\${body.name}` });
          return json(state.project);
        case "POST /api/projects":
          if (guard()) return fail("unsaved_changes", 409);
          if (body.name.includes("/")) return fail("invalid_name");
          state.project = makeProject(body.name, { path: `${body.parent}\\${body.name}` });
          return json(state.project);
        case "POST /api/projects/open": {
          if (guard()) return fail("unsaved_changes", 409);
          const copy = state.recoverable.find((item) => item.path === body.path);
          if (copy && body.recover === undefined) {
            const { name, saved_at, outdated, readable } = copy;
            return json({ detail: { code: "recovery_pending", message: "pending", path: body.path,
              details: { name, saved_at, outdated, readable } } }, 409);
          }
          state.recoverable = state.recoverable.filter((item) => item !== copy);
          // like the backend: another opening of a project (``session``), with the editor's text it recovers
          const recovered = body.recover ? (copy as { editor?: EditorBackup } | undefined)?.editor : undefined;
          state.project = makeProject(body.path.split("\\").pop(), {
            path: body.path, temporary: copy?.temporary ?? false, dirty: body.recover === true,
            autosave: body.recover ? { saved_at: "2026-12-20T10:00:00Z", problem: null } : null,
            session: `opened-${state.calls.length}`, ...(recovered ? { editor: recovered } : {}) });
          return json(state.project);
        }
        case "POST /api/projects/quick-session":
          if (guard()) return fail("unsaved_changes", 409);
          state.project = makeProject("Quick session", { temporary: true, path: "C:\\Temp\\databroom-session-1" });
          return json(state.project);
        case "PATCH /api/project":
          state.project = { ...state.project!, dirty: true };
          if (body.name) state.project.summary = { ...state.project.summary, name: body.name };
          if (body.engine) {
            state.project.manifest = {
              ...state.project.manifest, settings: body.engine === "inherit" ? {} : { engine: body.engine },
            };
          }
          if (body.parameters) {
            const { parameters: _, ...settings } = state.project.manifest.settings as Record<string, unknown>;
            state.project.manifest = {
              ...state.project.manifest,
              settings: { ...settings, ...(body.parameters.length ? { parameters: body.parameters } : {}) },
            };
          }
          return json(state.project);
        case "PUT /api/project/editor": {
          // like the backend: text sent for an earlier opening of a project is ignored
          if (!state.project || body.session !== state.project.session) return json(state.project);
          const { session: _, ...editor } = body;
          state.project = { ...state.project, editor, autosave: { saved_at: "2026-12-21T10:00:00Z", problem: null } };
          return json(state.project);
        }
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
