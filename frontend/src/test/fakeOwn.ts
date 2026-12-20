import type { FunctionRun, FunctionTry, OwnFunction, OwnOperation, OwnScope, ProjectState } from "../api/types";

/** The part of the fake backend with the user's own operations (``/api/custom``). Nothing runs: a function whose text
 *  says ``boom`` fails on line 5, ``loop`` runs out of time and ``random`` gives another result each time. */
export interface FakeOwn {
  /** Text of the files: name -> source. */
  project: Record<string, string>;
  library: Record<string, string>;
  /** SHA-256 (here: :func:`digest`) of the code allowed on this computer. */
  trusted: Set<string>;
  runs: FunctionRun[];
  /** A request that runs a function waits for it. */
  running: Promise<void> | null;
  /** The next step that is applied is cancelled while it runs. */
  stopNext?: boolean;
}

export const digest = (source: string) => `sha:${source.trimEnd()}`;

const PARAM = {
  nullable: false, choices: [], help: "", min: null, max: null, must_exist: true, ui: {}, default: null, required: true,
};
const KINDS: Record<string, string> = { Column: "column", Columns: "columns", str: "str", int: "int" };

/** A function in the style of the app: ``def name(df: pd.DataFrame, column: Column, text: str = "x")``. */
export function source(name: string, { title = name, engine = "pl", params = "", body = "return df" } = {}) {
  return `"""${title}"""\nimport x\n\ndef ${name}(df: ${engine}.DataFrame${params ? `, ${params}` : ""}):\n    ${body}\n`;
}

/** Like ``core_adapter.read_function``; null when the text has no function. */
export function readSource(text: string): OwnFunction | null {
  const found = text.match(/def (\w+)\(df: (pd|pl)\.DataFrame(?:, (.*))?\)/);
  if (!found) return null;
  const params = (found[3] ? found[3].split(", ") : []).map((item) => {
    const [, name, type, value] = item.match(/^(\w+): (\w+)(?: = (.*))?$/)!;
    return {
      ...PARAM, name, kind: KINDS[type],
      ...(value === undefined ? {} : { required: false, default: JSON.parse(value) as unknown }),
    };
  });
  const title = text.match(/^"""([^"\n]+)/)?.[1] ?? found[1];
  return {
    name: found[1], title, description: "", category: "custom", category_label: "", kind: "transform", summary: title,
    preset: false, legacy: false, order_sensitive: false, row_local: false, deprecated_by: null, params, example: null,
    engine: found[2] === "pd" ? "pandas" : "polars", source: text, sha256: digest(text),
  };
}

interface Helpers {
  json: (body: unknown, status?: number) => Response;
  fail: (code: string, status?: number, details?: unknown) => Response;
  changed: () => Response;
  remember: (datasetId: string) => void;
  project: () => ProjectState | null;
  setIssue: (datasetId: string, issue: null) => void;
  issues: () => Record<string, { code?: string | null } | null>;
}

export function ownRoutes(own: FakeOwn, { json, fail, changed, remember, project, setIssue, issues }: Helpers) {
  const describe = (scope: OwnScope, name: string): OwnOperation => {
    const text = own[scope][name];
    const read = readSource(text);
    const file = {
      type: "function" as const, scope, name, title: name, path: `C:\\${scope}\\operations\\${name}.py`, updated_at: null,
      source: text, sha256: digest(text), trusted: false, error: null,
    };
    if (!read) return { ...file, error: { code: "invalid_function", message: "write one function", line: 1 } };
    return { ...file, ...read, trusted: own.trusted.has(read.sha256) };
  };
  const lists = () => {
    const library = Object.keys(own.library).map((name) => describe("library", name));
    const inProject = Object.keys(own.project).map((name) => {
      const other = library.find((item) => item.name === name);
      const item = describe("project", name);
      return { ...item, library: !other ? null : other.sha256 === item.sha256 ? "same" as const : "different" as const };
    });
    const steps = Object.fromEntries((project()?.manifest.datasets ?? []).flatMap((dataset) =>
      dataset.steps.filter((step) => step.function === "custom_function").map((step) => {
        const read = readSource(String(step.kwargs.source))!;
        const now = inProject.find((item) => item.name === read.name);
        return [step.id, {
          name: read.name, title: read.title, sha256: read.sha256, trusted: own.trusted.has(read.sha256),
          outdated: now !== undefined && now.sha256 !== read.sha256,
        }];
      })));
    return { project: inProject, library, steps };
  };
  const untrusted = (text: string) => {
    const { name, sha256 } = readSource(text)!;
    return fail("untrusted_code", 409, { functions: [{ name, source: text, sha256 }] });
  };
  const write = (scope: OwnScope, text: string, base: string | null, overwrite: boolean) => {
    const read = readSource(text);
    if (!read) return fail("invalid_function", 422, { line: 1 });
    const there = own[scope][read.name];
    if (there !== undefined && !overwrite && ![base, read.sha256].includes(digest(there))) return fail("file_exists", 409);
    own[scope][read.name] = text;
    return json({ ...lists(), name: read.name, written: `C:\\${scope}\\operations\\${read.name}.py` });
  };

  /** The code of a step that names a function without it, or the answer when it cannot run (yet). */
  const stepCode = async (kwargs: Record<string, unknown>, preview = false): Promise<string | Response> => {
    const name = String(kwargs.name);
    const text = (kwargs.source as string | undefined) ?? own.project[name] ?? own.library[name];
    if (text === undefined) return fail("operation_not_found", 404);
    if (!own.trusted.has(digest(text))) return untrusted(text);
    await own.running;
    if (own.stopNext && !preview) {
      own.stopNext = false;
      return fail("function_cancelled", 409, { name, seconds: 600 });
    }
    if (text.includes("boom")) return fail("function_failed", 422, { reason: "KeyError: 'x'", line: 5, traceback: "Line 5" });
    if (own.project[name] === undefined) own.project[name] = text;
    return text;
  };

  const handle = async (method: string, path: string, body: any): Promise<Response | null> => {
    const copy = path.match(/^\/api\/custom\/operations\/([^/]+)\/(copy|update-steps)$/);
    const remove = path.match(/^\/api\/custom\/(project|library)\/([^/]+)$/);
    if (copy) {
      const name = decodeURIComponent(copy[1]);
      if (copy[2] === "copy") {
        return write(body.to, own[body.to === "project" ? "library" : "project"][name], null, body.overwrite ?? false);
      }
      const text = own.project[name];
      if (!own.trusted.has(digest(text))) return untrusted(text);
      const failed = [];
      const updated = [];
      for (const { dataset_id, step_id } of body.steps) {
        const dataset = project()!.manifest.datasets.find((item) => item.id === dataset_id)!;
        if (text.includes("boom")) {
          failed.push({ dataset_id, name: dataset.name, code: "function_failed", message: "failed",
                        details: { reason: "KeyError: 'x'", line: 5 } });
          continue;
        }
        remember(dataset_id);
        const step = dataset.steps.find((item) => item.id === step_id)!;
        step.kwargs = { ...step.kwargs, source: text };
        updated.push(step_id);
      }
      return json({ ...JSON.parse(await changed().text()), updated, failed });
    }
    if (remove && method === "DELETE") {
      delete own[remove[1] as OwnScope][decodeURIComponent(remove[2])];
      return json(lists());
    }
    switch (`${method} ${path}`) {
      case "GET /api/custom":
        return json(lists());
      case "GET /api/custom/runs":
        return json(own.runs);
      case "POST /api/custom/cancel":
        own.runs = own.runs.filter((run) => run.id !== body.run_id);
        return json({ ok: true });
      case "POST /api/custom/read": {
        const operation = readSource(body.source);
        return json({ operation, error: operation ? null : { message: "write one function", line: 1 } });
      }
      case "POST /api/custom":
        if (body.base_sha256 === null || own.trusted.has(body.base_sha256)) own.trusted.add(digest(body.source));
        return write(body.scope, body.source, body.base_sha256, body.overwrite ?? false);
      case "POST /api/custom/import": {
        // every .py file the fake lists holds the function "imported"
        return write(body.scope, source("imported", { title: "Importada" }), null, body.overwrite ?? false);
      }
      case "POST /api/custom/trust":
        for (const sha256 of body.sha256) own.trusted.add(sha256);
        for (const [id, issue] of Object.entries(issues())) if (issue?.code === "untrusted_code") setIssue(id, null);
        return changed();
      case "POST /api/custom/try": {
        const text = body.source as string;
        if (!own.trusted.has(digest(text))) {
          if (body.base_sha256 !== null && !own.trusted.has(body.base_sha256)) return untrusted(text);
          own.trusted.add(digest(text));
        }
        await own.running;
        const error = text.includes("boom")
          ? { code: "function_failed", message: "KeyError: 'x'", line: 5, traceback: "Traceback: KeyError" }
          : text.includes("loop") ? { code: "function_timed_out", message: "", line: null, traceback: "", seconds: 30 } : null;
        const answer: FunctionTry = {
          dataset_id: body.dataset_id, sample_rows: 1000, total_rows: 12480, engine: readSource(text)!.engine,
          data_engine: "polars", error, output: text.includes("print") ? "hola\n" : "", stable: !text.includes("random"),
          elapsed: 0.3,
          result: error ? null : {
            total_rows: 1000, total_columns: 2, rows: [[1, "a"], [2, null]],
            columns: [{ name: "order_id", dtype: "Int64", missing: 0 }, { name: "nota", dtype: "String", missing: 1 }],
          },
        };
        return json(answer);
      }
      default:
        return null;
    }
  };
  return { handle, stepCode };
}
