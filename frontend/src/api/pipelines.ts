import { useQueryClient } from "@tanstack/react-query";

import { sendJson } from "./client";
import { previewKey } from "./datasets";
import { useProjectMutation } from "./projects";
import type { ProjectState } from "./types";

export interface SavePipelineVariables {
  dataset_id: string;
  name: string;
  /** Export to this folder; omitted = the project's pipelines/ folder (listed in the project). */
  folder?: string;
  overwrite?: boolean;
}

/** Something a saved pipeline depends on (decision D8): snapshots copied beside it, manual cell edits. */
export type PipelineWarning =
  | { code: "snapshots"; aliases: string[] }
  | { code: "edit_cells" | "remove_rows"; count: number };

/** Saves the dataset's steps as a Core pipeline file; ``written`` is the path of the file. */
export const useSavePipeline = () =>
  useProjectMutation((variables: SavePipelineVariables) =>
    sendJson<ProjectState & { written: string; warnings?: PipelineWarning[] }>("POST", "/pipelines", variables),
  );

export interface ApplyPipelineVariables {
  dataset_id: string;
  pipeline_id?: string;
  path?: string;
}

/** Appends a pipeline's steps to the dataset, run on the full data (all or nothing). */
export function useApplyPipeline() {
  const queryClient = useQueryClient();
  const mutation = useProjectMutation((variables: ApplyPipelineVariables) =>
    sendJson<ProjectState>("POST", "/pipelines/apply", variables),
  );
  return {
    ...mutation,
    apply: async (variables: ApplyPipelineVariables) => {
      const state = await mutation.mutateAsync(variables);
      await queryClient.invalidateQueries({ queryKey: previewKey(variables.dataset_id) });
      return state;
    },
  };
}
