import { useQueryClient } from "@tanstack/react-query";

import { sendJson } from "./client";
import { datasetsKey, useProjectMutation } from "./projects";
import type { ProjectState } from "./types";

export type SnapshotAction = "update" | "revert" | "remove";

/**
 * Update a snapshot from its origin dataset, undo its last update, or remove it (only when unused).
 * Updating or undoing changes the data of the datasets that use it: their cached rows are dropped.
 */
export function useSnapshotAction() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation(({ id, action }: { id: string; action: SnapshotAction }) =>
    action === "remove"
      ? sendJson<ProjectState>("DELETE", `/snapshots/${encodeURIComponent(id)}`)
      : sendJson<ProjectState>("POST", `/snapshots/${encodeURIComponent(id)}/${action}`),
  );
  return {
    ...mutation,
    run: async (id: string, action: SnapshotAction) => {
      const state = await mutation.mutateAsync({ id, action });
      if (action !== "remove") await queryClient.invalidateQueries({ queryKey: datasetsKey });
      return state;
    },
  };
}
