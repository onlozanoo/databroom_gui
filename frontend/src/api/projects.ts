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

export function useFolders(path: string | null) {
  const query = path ? `?path=${encodeURIComponent(path)}` : "";
  return useQuery({
    queryKey: ["fs", "folders", path],
    queryFn: () => getJson<FolderListing>(`/fs/folders${query}`),
    retry: false,
  });
}

/** Mutation whose result is the new project state (or null when closed). */
function useProjectMutation<V, R extends ProjectState | null = ProjectState>(request: (variables: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (state) => {
      queryClient.setQueryData(projectKey, state);
      void queryClient.invalidateQueries({ queryKey: recentKey });
    },
  });
}

export const useCreateProject = () =>
  useProjectMutation((v: { parent: string; name: string; discard?: boolean }) =>
    sendJson<ProjectState>("POST", "/projects", v),
  );
export const useOpenProject = () =>
  useProjectMutation((v: { path: string; discard?: boolean }) => sendJson<ProjectState>("POST", "/projects/open", v));
export const useQuickSession = () =>
  useProjectMutation((v: { discard?: boolean }) => sendJson<ProjectState>("POST", "/projects/quick-session", v));
export const useSaveProject = () =>
  useProjectMutation((_: void) => sendJson<ProjectState>("POST", "/project/save"));
export const useSaveProjectAs = () =>
  useProjectMutation((v: { parent: string; name: string }) => sendJson<ProjectState>("POST", "/project/save-as", v));
export const useRenameProject = () =>
  useProjectMutation((v: { name: string }) => sendJson<ProjectState>("PATCH", "/project", v));
export const useCloseProject = () =>
  useProjectMutation<{ discard?: boolean }, null>(async (v) => {
    await sendJson<null>("POST", "/project/close", v);
    return null;
  });

export function useRemoveRecent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => sendJson<RecentProject[]>("POST", "/projects/recent/remove", { path }),
    onSuccess: (items) => queryClient.setQueryData(recentKey, items),
  });
}
