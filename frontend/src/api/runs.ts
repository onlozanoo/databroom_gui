import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, sendJson } from "./client";
import type { RunInfo } from "./types";

/** Runs of the app session (GUI-040-005: scripts run in a child process, never in the server). */
export const runsKey = ["runs"] as const;

/** The runs, newest first; polled while one is running (the status bar and the run buttons follow them). */
export function useRuns() {
  return useQuery({
    queryKey: runsKey,
    queryFn: () => getJson<RunInfo[]>("/runs"),
    refetchInterval: (query) => (query.state.data?.some((run) => run.status === "running") ? 1000 : false),
  });
}

/** One run with the last part of its output; polled while it runs. */
export function useRun(runId: string | null) {
  return useQuery({
    queryKey: [...runsKey, runId ?? "none"] as const,
    queryFn: () => getJson<RunInfo>(`/runs/${encodeURIComponent(runId!)}`),
    enabled: Boolean(runId),
    refetchInterval: (query) => (query.state.data?.status === "running" ? 500 : false),
  });
}

export interface RunScriptVariables {
  scriptId: string;
  timeout_seconds: number;
  /** The SHA-256 the user confirmed trusting (from the ``untrusted`` error of a first attempt). */
  trust_sha256?: string;
}

/** Starts a project script; a script this computer does not trust yet fails with ``untrusted``. */
export function useRunScript() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ scriptId, ...body }: RunScriptVariables) =>
      sendJson<RunInfo>("POST", `/scripts/${encodeURIComponent(scriptId)}/run`, body),
    onSuccess: (run) => {
      client.setQueryData([...runsKey, run.id], run);
      void client.invalidateQueries({ queryKey: runsKey, exact: true });
    },
  });
}

/** Stops a running script and everything it started. */
export function useCancelRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => sendJson<RunInfo>("POST", `/runs/${encodeURIComponent(runId)}/cancel`),
    onSuccess: (run) => {
      client.setQueryData([...runsKey, run.id], run);
      void client.invalidateQueries({ queryKey: runsKey });
    },
  });
}
