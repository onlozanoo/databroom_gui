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

async function parse<T>(response: Response): Promise<T> {
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const detail = body && typeof body === "object" ? body.detail : null;
    if (detail && typeof detail === "object" && typeof detail.code === "string") {
      throw new ApiError(
        detail.message ?? detail.code,
        response.status,
        detail.code,
        detail.path ?? null,
        detail.details && typeof detail.details === "object" ? detail.details : null,
      );
    }
    throw new ApiError(`${response.status} ${response.statusText}`.trim(), response.status);
  }
  return body as T;
}

export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`/api${path}`, { headers: { Accept: "application/json", ...limitHeader } });
  return parse<T>(response);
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
