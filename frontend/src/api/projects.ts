import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, sendJson } from "./client";
import type { FolderListing, ProjectState, RecentProject } from "./types";

export const projectKey = ["project"] as const;
export const recentKey = ["projects", "recent"] as const;

export function useProject() {
  return useQuery({ queryKey: projectKey, queryFn: () => getJson<ProjectState | null>("/project") });
}

export function useRecentProjects() {
  return useQuery({ queryKey: recentKey, queryFn: () => getJson<RecentProject[]>("/projects/recent") });
}

/** Subfolders of ``path``; with ``files`` also its data files (``kind`` "data") or pipeline files. */
export function useFolders(path: string | null, files = false, kind: "data" | "pipeline" = "data") {
  const params = new URLSearchParams();
  if (path) params.set("path", path);
  if (files) params.set("files", "true");
  if (files && kind !== "data") params.set("kind", kind);
  const query = params.size ? `?${params}` : "";
  return useQuery({
    queryKey: ["fs", "folders", path, files, kind],
    queryFn: () => getJson<FolderListing>(`/fs/folders${query}`),
    retry: false,
  });
}

/** Cached dataset previews; dropped whenever another project (or session) is loaded. */
export const datasetsKey = ["datasets"] as const;

/**
 * Mutation whose result is the new project state (or null when closed).
 * ``switchesProject``: the backend now holds another project, so cached dataset data is stale.
 */
export function useProjectMutation<V, R extends ProjectState | null = ProjectState>(
  request: (variables: V) => Promise<R>,
  switchesProject = false,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (state) => {
      if (switchesProject) queryClient.removeQueries({ queryKey: datasetsKey });
      queryClient.setQueryData(projectKey, state);
      void queryClient.invalidateQueries({ queryKey: recentKey });
    },
  });
}

export const useCreateProject = () =>
  useProjectMutation((v: { parent: string; name: string; discard?: boolean }) =>
    sendJson<ProjectState>("POST", "/projects", v), true,
  );
export const useOpenProject = () =>
  useProjectMutation((v: { path: string; discard?: boolean }) => sendJson<ProjectState>("POST", "/projects/open", v), true);
export const useQuickSession = () =>
  useProjectMutation((v: { discard?: boolean }) => sendJson<ProjectState>("POST", "/projects/quick-session", v), true);
export const useSaveProject = () =>
  useProjectMutation((_: void) => sendJson<ProjectState>("POST", "/project/save"));
export const useSaveProjectAs = () =>
  useProjectMutation((v: { parent: string; name: string }) => sendJson<ProjectState>("POST", "/project/save-as", v));
export const useRenameProject = () =>
  useProjectMutation((v: { name: string }) => sendJson<ProjectState>("PATCH", "/project", v));
/** Remember the module last used with the project (UI state: the project is not marked as changed). */
export const useSelectModule = () =>
  useProjectMutation((moduleId: string) =>
    sendJson<ProjectState>("POST", "/project/active-module", { module_id: moduleId }),
  );
export const useCloseProject = () =>
  useProjectMutation<{ discard?: boolean }, null>(async (v) => {
    await sendJson<null>("POST", "/project/close", v);
    return null;
  }, true);

export function useRemoveRecent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => sendJson<RecentProject[]>("POST", "/projects/recent/remove", { path }),
    onSuccess: (items) => queryClient.setQueryData(recentKey, items),
  });
}
