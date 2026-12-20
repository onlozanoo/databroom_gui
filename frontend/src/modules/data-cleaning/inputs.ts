import type { TFunction } from "i18next";

import type { ProjectState } from "../../api/types";
import type { InputChoice } from "../../operations/ParamField";

/**
 * What a join / concat step of ``datasetId`` can use: the other datasets of the project (their current
 * state, frozen in a snapshot when the step is applied) and the project's snapshots (by alias).
 */
export function inputChoices(t: TFunction, project: ProjectState | null | undefined, datasetId: string): InputChoice[] {
  if (!project) return [];
  const datasets: InputChoice[] = project.manifest.datasets
    .filter((item) => item.id !== datasetId)
    .map((item) => ({
      value: item.id,
      label: item.name,
      group: "dataset",
      note: project.issues?.[item.id] ? t("operations.form.inputFailing") : t("operations.form.input_dataset"),
    }));
  const snapshots: InputChoice[] = (project.manifest.snapshots ?? []).map((entry) => {
    const status = project.snapshots?.[entry.id];
    const notes = [t("snapshots.shape", { rows: entry.rows, columns: entry.columns })];
    if (status?.outdated) notes.push(t("snapshots.outdated"));
    return {
      value: entry.alias,
      label: entry.name && entry.name !== entry.alias ? `${entry.name} (${entry.alias})` : entry.alias,
      group: "snapshot",
      note: notes.join(" · "),
    };
  });
  return [...datasets, ...snapshots];
}

/** Column names of a chosen input: a dataset's current columns (``preview``) or a snapshot's schema. */
export function inputColumns(project: ProjectState | null | undefined, value: string, preview: string[] | undefined): string[] {
  if (!project || !value) return [];
  if (project.manifest.datasets.some((item) => item.id === value)) return preview ?? [];
  const entry = (project.manifest.snapshots ?? []).find((item) => item.alias === value);
  return entry ? entry.schema.map((column) => column.name) : [];
}
