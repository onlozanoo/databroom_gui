/** What is said of a dataset linked to a workflow, and what can be done with it, the same everywhere it is shown. */
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import { useProject } from "../api/projects";
import { useDatasetLinks, useRefreshDataset, type DatasetLink } from "../api/published";
import type { DatasetEntry } from "../api/types";
import { errorText } from "../i18n/errors";
import { formatMoment } from "../ui/format";
import { useWorkspaceDialogs } from "./store";

export type LinkState = "cycle" | "missing_workflow" | "missing_node" | "outdated" | "before" | "unknown" | "current";

export function linkState(link: DatasetLink): LinkState {
  if (link.missing) return `missing_${link.missing}`;
  if (link.cycle) return "cycle";
  if (link.outdated) return "outdated";
  if (link.before.length) return "before";
  return link.outdated === null ? "unknown" : "current";
}

export interface LinkAbout {
  link: DatasetLink;
  state: LinkState;
  /** Something is to be done or known about it. */
  warns: boolean;
  workflow: string;
  /** Where it comes from, and what its state means. */
  origin: string;
  text: string;
  /** Its workflow and its node are there, and it is not made from itself. */
  canRefresh: boolean;
}

/** What to say of each linked dataset, or nothing of one that is not (or that is still being asked). */
export function useLinkAbout(): (dataset: DatasetEntry | null | undefined) => LinkAbout | null {
  const { t, i18n } = useTranslation();
  const links = useDatasetLinks();
  const manifest = useProject().data?.manifest;
  return (dataset) => {
    const link = dataset ? links[dataset.id] : undefined;
    const published = dataset ? manifest?.sources[dataset.source ?? ""]?.published : undefined;
    if (!link || !published) return null;
    const state = linkState(link);
    const workflow = manifest?.workflows?.find((item) => item.id === link.workflow)?.name ?? "";
    const date = formatMoment(published.published_at, i18n.language);
    const names = link.before.map((id) => manifest?.datasets.find((item) => item.id === id)?.name ?? id).join(", ");
    return {
      link, state, workflow,
      warns: state !== "current" && state !== "unknown",
      origin: t(!workflow ? "links.originGone" : link.label ? "links.originNamed" : "links.origin", { workflow, name: link.label, date }),
      text: t(`links.state_${state}`, { names }),
      canRefresh: !link.missing && !link.cycle,
    };
  };
}

/** Update a dataset from its workflow, and what went wrong with the last one. */
export function useRefreshLink() {
  const { t } = useTranslation();
  const refresh = useRefreshDataset();
  const engine = useWorkspaceDialogs((state) => state.defaultEngine);
  const cancelled = refresh.error instanceof ApiError && refresh.error.code === "task_cancelled";
  return {
    pending: refresh.isPending ? refresh.variables?.dataset ?? null : null,
    error: refresh.isError && !cancelled ? errorText(t, refresh.error) : null,
    run: (dataset: string) => void refresh.run(dataset, engine).catch(() => undefined),
  };
}

/** Where the Pipeline Builder is told which workflow and node to open. */
export interface WorkflowPlace {
  workflow: string;
  node?: string;
}
