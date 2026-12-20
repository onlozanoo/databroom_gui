import type {
  FunctionRun, FunctionTry, MacroDefinition, MacroField, OperationParam, OwnFunction, OwnMacro, OwnOperation, OwnScope,
  ProjectState,
} from "../api/types";
import { OPERATIONS } from "./operations";

/** The part of the fake backend with the user's own operations (``/api/custom``). Nothing runs: a function whose text
 *  says ``boom`` fails on line 5, ``loop`` runs out of time and ``random`` gives another result each time. */
export interface FakeOwn {
  /** Text of the files: name -> source. */
  project: Record<string, string>;
  library: Record<string, string>;
  macros?: Record<OwnScope, Record<string, MacroDefinition>>;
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

const paramOf = (operation: string, name: string) =>
  OPERATIONS.find((item) => item.name === operation)!.params.find((param) => param.name === name)!;

/** Like ``core_adapter.read_macro``. */
export function readMacro(definition: MacroDefinition): OwnMacro {
  const params = definition.fields.map((field): OperationParam => {
    const [target] = field.targets;
    const param = paramOf(definition.steps[target.step].function, target.param);
    return {
      ...param, name: field.name, required: !("default" in field), default: field.default ?? null,
      must_exist: target.step === 0 && param.must_exist, ui: { label: field.label },
    };
  });
  const example = Object.fromEntries(definition.fields.flatMap(({ name, targets: [target] }) => {
    const value = definition.steps[target.step].kwargs[target.param];
    return value === undefined ? [] : [[name, value]];
  }));
  return {
    name: definition.name, title: definition.title, description: definition.description, category: "transformation",
    category_label: "", kind: "transform", summary: definition.title, preset: true, legacy: false, order_sensitive: false,
    row_local: false, deprecated_by: null, params, example, steps: definition.steps, definition,
    sha256: `sha:${JSON.stringify(definition)}`,
  };
}

/** Like ``core_adapter.macro_draft``: every parameter of the steps, the columns once. */
function draftOf(steps: MacroDefinition["steps"], fields: MacroDefinition["fields"] | null, columns: string[] | null) {
  const rows: MacroField[] = [];
  steps.forEach(({ function: operation, kwargs }, step) => {
    for (const param of OPERATIONS.find((item) => item.name === operation)!.params) {
      const target = { step, param: param.name };
      const value = kwargs[param.name] ?? param.default;
      const asked = fields?.find((field) => field.targets.some((item) => item.step === step && item.param === param.name));
      const column = ["column", "columns"].includes(param.kind) && Boolean(value);
      const same = rows.find((row) => asked ? row.name === asked.name
        : column && row.param.kind === param.kind && JSON.stringify(row.value) === JSON.stringify(value));
      if (same) {
        same.targets.push(target);
        continue;
      }
      const known = columns === null || [value].flat().every((name) => columns.includes(String(name)));
      rows.push({
        name: asked?.name ?? (rows.some((row) => row.name === param.name) ? `${param.name}_${step}` : param.name),
        label: asked?.label ?? null, ask: fields ? Boolean(asked) : column && known, value: asked?.default ?? value,
        targets: [target], param,
      });
    }
  });
  return rows;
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
  const macros = (own.macros ??= { project: {}, library: {} });
  const describeMacro = (scope: OwnScope, name: string): OwnOperation => ({
    type: "macro", scope, path: `C:\\${scope}\\operations\\${name}.json`, updated_at: null, source: null, trusted: true,
    error: null, ...readMacro(macros[scope][name]),
  });
  const listOf = (scope: OwnScope) => [
    ...Object.keys(own[scope]).map((name) => describe(scope, name)),
    ...Object.keys(macros[scope]).map((name) => describeMacro(scope, name)),
  ];
  const lists = () => {
    const library = listOf("library");
    const inProject = listOf("project").map((item) => {
      const other = library.find((entry) => entry.name === item.name && entry.type === item.type);
      return { ...item, library: !other ? null : other.sha256 === item.sha256 ? "same" as const : "different" as const };
    });
    const steps = Object.fromEntries((project()?.manifest.datasets ?? []).flatMap((dataset) =>
      dataset.steps.filter((step) => ["custom_function", "macro"].includes(step.function)).map((step) => {
        if (step.function === "macro") {
          const { name, title, sha256 } = readMacro(step.kwargs.definition as MacroDefinition);
          const now = inProject.find((item) => item.name === name && item.type === "macro");
          return [step.id, {
            type: "macro" as const, name, title, sha256, trusted: true, outdated: now !== undefined && now.sha256 !== sha256,
          }];
        }
        const read = readSource(String(step.kwargs.source))!;
        const now = inProject.find((item) => item.name === read.name);
        return [step.id, {
          type: "function" as const, name: read.name, title: read.title, sha256: read.sha256, trusted: own.trusted.has(read.sha256),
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

  const writeMacro = (scope: OwnScope, definition: MacroDefinition, base: string | null, overwrite: boolean) => {
    const { name } = definition;
    const there = macros[scope][name];
    if (own[scope][name] !== undefined) return fail("name_taken", 409, { name, type: "function" });
    if (there && !overwrite && ![base, readMacro(definition).sha256].includes(readMacro(there).sha256)) return fail("file_exists", 409);
    macros[scope][name] = definition;
    return json({ ...lists(), name, written: `C:\\${scope}\\operations\\${name}.json` });
  };
  /** The step of a macro as it is recorded. */
  const stepMacro = (kwargs: Record<string, unknown>) => {
    const name = String(kwargs.name);
    const definition = (kwargs.definition as MacroDefinition | undefined) ?? macros.project[name] ?? macros.library[name];
    macros.project[definition.name] ??= definition;
    return { definition, params: kwargs.params };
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

  const handle = async (method: string, path: string, body: any, query?: string): Promise<Response | null> => {
    const copy = path.match(/^\/api\/custom\/operations\/([^/]+)\/(copy|update-steps)$/);
    const remove = path.match(/^\/api\/custom\/(project|library)\/([^/]+)$/);
    if (copy) {
      const name = decodeURIComponent(copy[1]);
      if (copy[2] === "copy" && body.type === "macro") {
        return writeMacro(body.to, macros[body.to === "project" ? "library" : "project"][name], null, body.overwrite ?? false);
      }
      if (copy[2] === "copy") {
        return write(body.to, own[body.to === "project" ? "library" : "project"][name], null, body.overwrite ?? false);
      }
      const text = own.project[name];
      if (text === undefined) {
        for (const { dataset_id, step_id } of body.steps) {
          remember(dataset_id);
          const dataset = project()!.manifest.datasets.find((item) => item.id === dataset_id)!;
          const step = dataset.steps.find((item) => item.id === step_id)!;
          step.kwargs = { ...step.kwargs, definition: macros.project[name] };
        }
        const updated = body.steps.map((item: { step_id: string }) => item.step_id);
        return json({ ...JSON.parse(await changed().text()), updated, failed: [] });
      }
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
      const name = decodeURIComponent(remove[2]);
      delete (query?.includes("type=macro") ? macros : own)[remove[1] as OwnScope][name];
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
      case "POST /api/custom/macros/read":
        return json({ operation: readMacro(body.definition), error: null });
      case "POST /api/custom/macros/draft": {
        if (body.definition) {
          const { steps, fields } = body.definition as MacroDefinition;
          return json({ steps, fields: draftOf(steps, fields, null), step_ids: [], problems: {}, columns: null });
        }
        const dataset = project()!.manifest.datasets.find((item) => item.id === body.dataset_id)!;
        const problemOf = (name: string) =>
          name === "join" ? "datasets" : name === "edit_cells" ? "cells" : ["custom_function", "macro"].includes(name) ? "own" : null;
        const problems = Object.fromEntries(dataset.steps.filter((step) => problemOf(step.function))
          .map((step) => [step.id, problemOf(step.function)]));
        const chosen = dataset.steps.filter((step) => !problems[step.id]
          && (body.step_ids ? body.step_ids.includes(step.id) : step.enabled));
        const steps = chosen.map((step) => ({ function: step.function, kwargs: step.kwargs }));
        const columns = ["order_id", "amount"];
        return json({ steps, fields: draftOf(steps, null, columns), step_ids: chosen.map((step) => step.id), problems, columns });
      }
      case "POST /api/custom/macros": {
        // like the backend: the values go to the steps, and the ones that are asked become fields
        const steps = structuredClone(body.steps) as MacroDefinition["steps"];
        for (const { value, targets } of body.fields as MacroField[]) {
          for (const { step, param } of targets) {
            const { default: usual } = paramOf(steps[step].function, param);
            if (value === null || (!(param in steps[step].kwargs) && value === usual)) delete steps[step].kwargs[param];
            else steps[step].kwargs[param] = value;
          }
        }
        const fields = (body.fields as MacroField[]).filter((field) => field.ask).map(({ name, label, value, targets }) => ({
          name, label: label!, targets, ...([value].flat().some((item) => item === "order_id") ? {} : { default: value }),
        }));
        const name = body.name ?? body.title.toLowerCase().replace(/\W+/g, "_");
        const { title, description, scope, base_sha256, overwrite } = body;
        return writeMacro(scope, { name, title, description, steps, fields }, base_sha256 ?? null, overwrite ?? false);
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
  return { handle, stepCode, stepMacro };
}
