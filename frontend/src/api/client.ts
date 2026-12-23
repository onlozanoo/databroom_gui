/** Error returned by the backend: ``code`` is stable and translated by the UI (errors.<code>). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string = "unknown",
    readonly path: string | null = null,
    /** Structured data of some errors, used to build a translated message (errors.<code>). */
    readonly details: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// Writes carry this header: the server rejects writes without it (see api/security.py)
const CLIENT_HEADER = { "X-Databroom-Client": "1" };

/** Sent with every request: any of them can run the steps of a dataset, and so the user's functions. */
const limitHeader: Record<string, string> = {};

/** How long one of the user's functions can run (the limit of the scripts, a preference of this computer). */
export function setFunctionLimit(seconds: number) {
  limitHeader["X-Databroom-Function-Limit"] = String(seconds);
}

/** The error of an answer with ``status`` and its ``detail`` (``{code, message, path, details}``). */
function apiError(status: number, statusText: string, detail: unknown): ApiError {
  if (detail && typeof detail === "object" && typeof (detail as { code?: unknown }).code === "string") {
    const known = detail as { code: string; message?: string; path?: string | null; details?: unknown };
    return new ApiError(
      known.message ?? known.code,
      status,
      known.code,
      known.path ?? null,
      known.details && typeof known.details === "object" ? (known.details as Record<string, unknown>) : null,
    );
  }
  return new ApiError(`${status} ${statusText}`.trim(), status);
}

async function parse<T>(response: Response): Promise<T> {
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw apiError(response.status, response.statusText, body && typeof body === "object" ? body.detail : null);
  }
  return body as T;
}

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api${path}`, { headers: { Accept: "application/json", ...limitHeader }, signal });
  return parse<T>(response);
}

/** A long request the server runs as a task (``GET /api/tasks``). */
export interface TaskSummary {
  id: string;
  kind: "import" | "sample" | "read" | "parquet" | "process" | "export" | "code" | "notebook" | "workflow";
  /** The file being imported, or the dataset's name. */
  name: string;
  dataset_id: string | null;
  status: "running" | "cancelling" | "done" | "failed" | "cancelled";
  /** Seconds since it started (until it ended). */
  elapsed: number;
}

interface TaskOutcome extends TaskSummary {
  result?: unknown;
  error?: { status: number; detail: unknown };
}

/** Ask about a task soon at first, then every second. */
const TASK_POLL_MS = [250, 500, 1000];
const TASK_HEADER = { "X-Databroom-Task": "1" };

/** Tasks this window started: their answer reaches whoever asked. The status bar refreshes what others change. */
export const ownTasks = new Set<string>();
const taskListeners = new Set<() => void>();

/** ``listener`` is called when this window starts waiting for a task. Returns how to stop listening. */
export function onTaskStarted(listener: () => void): () => void {
  taskListeners.add(listener);
  return () => taskListeners.delete(listener);
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });
}

/**
 * A request whose work may take long (importing, processing every row, exporting...). The server answers as usual
 * when the work ends soon; otherwise at once with a task, which this asks about until it ends: no request waits
 * longer than the browser allows, and the status bar can list and cancel it. The answer (or the error) is the
 * request's; ``onTask`` is told the task; a cancelled one ends in the ``task_cancelled`` error. An aborted ``signal`` stops asking, not the task.
 */
export async function runTask<T>(
  method: "GET" | "POST" | "PUT",
  path: string,
  body: unknown = {},
  signal?: AbortSignal,
  onTask?: (task: string) => void,
): Promise<T> {
  const write = method !== "GET";
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(write ? { "Content-Type": "application/json", ...CLIENT_HEADER } : {}),
      ...limitHeader,
      ...TASK_HEADER,
    },
    body: write ? JSON.stringify(body) : undefined,
    signal,
  });
  if (response.status !== 202) return parse<T>(response);
  const { task } = (await response.json()) as { task: TaskSummary };
  ownTasks.add(task.id);
  onTask?.(task.id);
  taskListeners.forEach((listener) => listener());
  for (let round = 0; ; round++) {
    await pause(TASK_POLL_MS[Math.min(round, TASK_POLL_MS.length - 1)], signal);
    const state = await getJson<TaskOutcome>(`/tasks/${encodeURIComponent(task.id)}`);
    if (state.status === "done") return state.result as T;
    if ((state.status === "failed" || state.status === "cancelled") && state.error) {
      throw apiError(state.error.status, "", state.error.detail);
    }
  }
}

export async function sendJson<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body: unknown = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { Accept: "application/json", "Content-Type": "application/json", ...CLIENT_HEADER, ...limitHeader },
    body: JSON.stringify(body),
    signal,
  });
  return parse<T>(response);
}
