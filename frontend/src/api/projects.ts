import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, sendJson } from "./client";
import { withReview } from "./review";
import type { EngineChoice, FolderListing, ProjectState, RecentProject, RecoverableProject } from "./types";

export const projectKey = ["project"] as const;
/** What Home lists: recent projects and changes to recover. */
const projectsKey = ["projects"] as const;
export const recentKey = [...projectsKey, "recent"] as const;
const recoverableKey = [...projectsKey, "recovery"] as const;

export function useProject() {
  return useQuery({ queryKey: projectKey, queryFn: () => getJson<ProjectState | null>("/project") });
}

export function useRecentProjects() {
  return useQuery({ queryKey: recentKey, queryFn: () => getJson<RecentProject[]>("/projects/recent") });
}

/** Projects and quick sessions with unsaved changes from a session that did not close. */
export function useRecoverable() {
  return useQuery({ queryKey: recoverableKey, queryFn: () => getJson<RecoverableProject[]>("/projects/recovery") });
}

/** Delete the unsaved changes of a project, or a whole quick session. */
export function useDiscardRecovery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => sendJson<RecoverableProject[]>("POST", "/projects/recovery/discard", { path }),
    onSuccess: (items) => queryClient.setQueryData(recoverableKey, items),
  });
}

/** Files a folder can list: importable data, pipelines or workflows (*.json) or functions (*.py). */
export type FileKind = "data" | "pipeline" | "function" | "workflow";

/** Subfolders of ``path``; with ``files`` also its files of ``kind``. */
export function useFolders(path: string | null, files = false, kind: FileKind = "data") {
  const params = new URLSearchParams();
  if (path) params.set("path", path);
  if (files) params.set("files", "true");
  // the server lists workflows as it lists pipelines: both are *.json
  if (files && kind !== "data") params.set("kind", kind === "workflow" ? "pipeline" : kind);
  const query = params.size ? `?${params}` : "";
  return useQuery({
    queryKey: ["fs", "folders", path, files, kind],
    queryFn: () => getJson<FolderListing>(`/fs/folders${query}`),
    retry: false,
  });
}

/** Cached workflows (api/workflows.ts), dropped with another project for the same reason. */
export const workflowsKey = ["workflows"] as const;
/** Cached dataset previews; dropped whenever another project (or session) is loaded. */
export const datasetsKey = ["datasets"] as const;
/** How the datasets linked to a workflow stand (api/published.ts). */
export const linksKey = [...datasetsKey, "links"] as const;
/** The runs of a workflow (api/workflowRuns.ts). */
export const runsOf = (project: string, id: string) => [...workflowsKey, project, id, "runs"] as const;
/** The user's own operations and the steps that use them (api/custom.ts). */
export const customKey = ["custom"] as const;

/**
 * Mutation whose result is the new project state (or null when closed).
 * ``switchesProject``: the backend now holds another project, so cached dataset data is stale.
 * When it needs to run code this computer has not confirmed, the user reviews it first (``withReview``).
 */
export function useProjectMutation<V, R extends ProjectState | null = ProjectState>(
  request: (variables: V) => Promise<R>,
  switchesProject = false,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (variables: V) => withReview(() => request(variables)),
    onSuccess: (state) => {
      if (switchesProject) {
        queryClient.removeQueries({ queryKey: datasetsKey });
        queryClient.removeQueries({ queryKey: workflowsKey });
      }
      queryClient.setQueryData(projectKey, state);
      void queryClient.invalidateQueries({ queryKey: projectsKey });
      void queryClient.invalidateQueries({ queryKey: customKey });
    },
  });
}

export const useCreateProject = () =>
  useProjectMutation((v: { parent: string; name: string; discard?: boolean }) =>
    sendJson<ProjectState>("POST", "/projects", v), true,
  );
/** ``recover``: with the unsaved changes of a session that did not close, or without them (deleting them). When
 *  there are some and it is not given, the backend answers ``recovery_pending``. */
export const useOpenProject = () =>
  useProjectMutation((v: { path: string; discard?: boolean; recover?: boolean }) =>
    sendJson<ProjectState>("POST", "/projects/open", v), true,
  );
export const useQuickSession = () =>
  useProjectMutation((v: { discard?: boolean }) => sendJson<ProjectState>("POST", "/projects/quick-session", v), true);
export const useSaveProject = () =>
  useProjectMutation((_: void) => sendJson<ProjectState>("POST", "/project/save"));
export const useSaveProjectAs = () =>
  useProjectMutation((v: { parent: string; name: string }) => sendJson<ProjectState>("POST", "/project/save-as", v));
export const useRenameProject = () =>
  useProjectMutation((v: { name: string }) => sendJson<ProjectState>("PATCH", "/project", v));
/** ``inherit``: the project sets none. The datasets without an engine of their own are read again with it. */
export function useSetProjectEngine() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation((v: { engine: EngineChoice | "inherit" }) =>
    sendJson<ProjectState>("PATCH", "/project", v));
  const { mutate } = mutation;
  return {
    ...mutation,
    mutate: (v: { engine: EngineChoice | "inherit" }) =>
      mutate(v, { onSuccess: () => void queryClient.invalidateQueries({ queryKey: datasetsKey }) }),
  };
}
/** Remember the module last used with the project and its view (UI state: the project is not marked as changed). */
export const useSelectModule = () =>
  useProjectMutation(({ moduleId, view }: { moduleId: string; view?: string }) =>
    sendJson<ProjectState>("POST", "/project/active-module", { module_id: moduleId, view }),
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
