/** How much of this computer the workflows may use, and what the results kept for the next runs take. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, sendJson } from "./client";
import type { ProjectState } from "./types";

export interface Resources {
  /** Memory and disk for results that may be needed again; 0: none. */
  memory_mb: number;
  disk_mb: number;
  /** How many nodes run at once. */
  parallel: number;
}

export const MAX_MB = 1024 * 1024;
export const MAX_PARALLEL = 16;

export interface CacheUsage {
  memory_bytes: number;
  disk: { results: number; bytes: number };
}

const resourcesKey = ["resources"] as const;
const usageKey = ["workflow-cache"] as const;

/** The general limits, of every project on this computer. */
export const useResources = () =>
  useQuery({ queryKey: resourcesKey, queryFn: () => getJson<Resources>("/settings/resources") });

export function useSetResources() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (limits: Resources) => sendJson<Resources>("PUT", "/settings/resources", limits),
    onSuccess: (kept) => {
      client.setQueryData(resourcesKey, kept);
      return client.invalidateQueries({ queryKey: usageKey }); // what does not fit any more is gone
    },
  });
}

/** What the open project keeps. */
export const useCacheUsage = (project: ProjectState | null | undefined) =>
  useQuery({
    queryKey: [...usageKey, project?.session ?? project?.path],
    queryFn: () => getJson<CacheUsage>("/workflow-cache"),
    enabled: Boolean(project),
    staleTime: 0,
    retry: false,
  });

export function useEmptyCache() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => sendJson<CacheUsage>("DELETE", "/workflow-cache"),
    onSuccess: () => client.invalidateQueries({ queryKey: usageKey }),
  });
}
