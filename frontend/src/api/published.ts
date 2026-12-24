/** Results of the project's workflows as datasets of the project (projects/published.py). */
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, runTask, sendJson } from "./client";
import { invalidateSource } from "./datasets";
import { linksKey, runsOf, useProject, useProjectMutation } from "./projects";
import type { EngineChoice, ProjectState } from "./types";

/** How a dataset linked to a workflow stands. */
export interface DatasetLink {
  workflow: string;
  node: string;
  /** The name of that node, when it has one of its own. */
  label: string | null;
  /** The node would give other data now; null: that cannot be told. */
  outdated: boolean | null;
  /** What it comes from that is not in the project any more. */
  missing: "workflow" | "node" | null;
  /** The datasets it is made from that are outdated. */
  before: string[];
  /** It is made from itself. */
  cycle: boolean;
}

/** A number for each part of the project's state: another one when it changes. */
const seen = new WeakMap<object, number>();
let parts = 0;
function identity(part: object | undefined): number {
  if (!part) return 0;
  if (!seen.has(part)) seen.set(part, ++parts);
  return seen.get(part)!;
}

/** How each linked dataset stands, by id. Asked again when the datasets change, or the workflows there are; the
 *  Pipeline Builder says when one of these is another. */
export function useDatasetLinks(): Record<string, DatasetLink> {
  const manifest = useProject().data?.manifest;
  const enabled = Object.values(manifest?.sources ?? {}).some((source) => source.published);
  const query = useQuery({
    queryKey: [
      ...linksKey, identity(manifest?.datasets), identity(manifest?.sources), (manifest?.workflows ?? []).map((item) => item.id),
    ],
    queryFn: () => getJson<Record<string, DatasetLink>>("/dataset-links"),
    enabled,
    retry: false,
    placeholderData: (previous: Record<string, DatasetLink> | undefined) => previous,
  });
  return (enabled && query.data) || NONE;
}
const NONE: Record<string, DatasetLink> = {};

export interface NewDataset {
  node: string;
  name: string;
  linked: boolean;
}

/** Make datasets of the project from results of a complete run; the answer has their ids, in the same order. */
export function usePublishDatasets(workflow: string) {
  const client = useQueryClient();
  return useProjectMutation(async ({ run, datasets, partial }: { run: string; datasets: NewDataset[]; partial: boolean }) => {
    const id = encodeURIComponent(workflow);
    const state = await runTask<ProjectState & { published: string[] }>(
      "POST", `/workflows/${id}/runs/${encodeURIComponent(run)}/datasets`, { datasets, allow_partial: partial },
    );
    void client.invalidateQueries({ queryKey: runsOf(state.path, workflow) }); // the record of the run says what it made
    return state;
  });
}

/** Give a linked dataset what its workflow gives now; its own steps are kept and run again (undoable). */
export function useRefreshDataset() {
  const client = useQueryClient();
  const mutation = useProjectMutation(({ dataset, engine }: { dataset: string; engine: EngineChoice }) =>
    runTask<ProjectState & { refreshed: { changed: boolean } }>(
      "POST", `/datasets/${encodeURIComponent(dataset)}/refresh`, { engine },
    ));
  return {
    ...mutation,
    run: async (dataset: string, engine: EngineChoice) => {
      const state = await mutation.mutateAsync({ dataset, engine });
      // the same data can come from something else, which is a change the project's state does not show
      void client.invalidateQueries({ queryKey: linksKey });
      if (state.refreshed.changed) await invalidateSource(client, dataset);
      return state;
    },
  };
}

/** Make a linked dataset independent: it keeps its data and its steps (undoable). */
export const useUnlinkDataset = () =>
  useProjectMutation((dataset: string) =>
    sendJson<ProjectState>("DELETE", `/datasets/${encodeURIComponent(dataset)}/link`));
