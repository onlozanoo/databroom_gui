import { useCallback } from "react";

import { useCodeLanguages, useGeneratedCode, usePipelineCode } from "../api/code";
import { useProject } from "../api/projects";
import { useSample } from "../api/samples";
import type { CodeLanguage, DatasetEntry, GeneratedCode, PipelineEntry } from "../api/types";
import { draftKey, pipelineKey, useCodeWorkspace, type CodeDraft } from "./store";

/** What the code is generated from: a dataset's steps, or a project pipeline applied to a dataset's source. */
export type CodeTarget =
  | { kind: "dataset"; dataset: DatasetEntry }
  | { kind: "pipeline"; pipeline: PipelineEntry; dataset: DatasetEntry };

/**
 * The code's target in the Code module: the active dataset, or the project pipeline chosen as source applied to
 * the dataset chosen for it (the active one by default). A pipeline or dataset no longer in the project falls back.
 */
export function useCodeTarget(active: DatasetEntry | null): CodeTarget | null {
  const project = useProject();
  const pipelineId = useCodeWorkspace((state) => state.codeSource);
  const chosen = useCodeWorkspace((state) => (state.codeSource ? state.pipelineDataset[state.codeSource] : undefined));
  if (!active) return null;
  const manifest = project.data?.manifest;
  const pipeline = pipelineId ? manifest?.pipelines.find((item) => item.id === pipelineId) : undefined;
  if (!pipeline) return { kind: "dataset", dataset: active };
  return { kind: "pipeline", pipeline, dataset: manifest?.datasets.find((item) => item.id === chosen) ?? active };
}

/** The name the target is shown with: the pipeline's or the dataset's. */
export const targetName = (target: CodeTarget) =>
  target.kind === "pipeline" ? target.pipeline.name ?? target.pipeline.path : target.dataset.name;

/** Key of the target's drafts and chosen step: the dataset id, or the pipeline applied to it. */
export const targetKey = (target: CodeTarget) =>
  target.kind === "dataset" ? target.dataset.id : pipelineKey(target.pipeline.id, target.dataset.id);

export interface DatasetCode extends EditedCode {
  languages: CodeLanguage[];
  /** The generated code of the dataset state shown (``undefined`` while loading or after an error). */
  generated: GeneratedCode | undefined;
  error: unknown;
  /** The dataset works on a sample: the code is generated with every row of its file, which takes longer. */
  sampled: boolean;
  /** Edits are possible on the current state only; an earlier state is shown read-only. */
  editable: boolean;
}

/** Generated code without its "Date:" header line, which changes each time the code is generated. */
const withoutDate = (code: string) => code.replace(/^(#|--) Date: .*$/m, "");

export interface EditedCode {
  /** What the editor shows: the edited draft or the generated code. */
  text: string;
  draft: CodeDraft | undefined;
  /** What it is generated from changed after the draft was edited: it no longer matches. */
  outdated: boolean;
  edit: (code: string) => void;
  regenerate: () => void;
}

/** The generated code ``generated`` with the user's edits, kept with ``key`` (none when it is not ``editable``). */
export function useDraft(key: string, generated: string | undefined, editable = true): EditedCode {
  const kept = useCodeWorkspace((state) => state.drafts[key]);
  const setDraft = useCodeWorkspace((state) => state.setDraft);
  const discardDraft = useCodeWorkspace((state) => state.discardDraft);
  const draft = editable ? kept : undefined;
  const edit = useCallback(
    (code: string) => {
      if (generated !== undefined) setDraft(key, { code, base: kept?.base ?? generated });
    },
    [key, generated, kept, setDraft],
  );
  return {
    text: draft?.code ?? generated ?? "",
    draft,
    outdated: Boolean(draft && generated !== undefined && withoutDate(draft.base) !== withoutDate(generated)),
    edit,
    regenerate: () => discardDraft(key),
  };
}

/**
 * The code of the target in the chosen language: generated from the dataset's steps or the pipeline's (state
 * ``viewed`` or the whole history) and, on the last state, the user's edits. Edits are never synced back to the
 * steps.
 */
export function useCode(target: CodeTarget, viewed: number | null): DatasetCode {
  const language = useCodeWorkspace((state) => state.language);
  const languages = useCodeLanguages();
  const sampled = useSample(target.dataset) !== null;
  const pipeline = target.kind === "pipeline" ? target.pipeline : null;
  const datasetQuery = useGeneratedCode(target.dataset, language, viewed, !pipeline);
  const pipelineQuery = usePipelineCode(pipeline, target.dataset, language, viewed, Boolean(pipeline));
  const query = pipeline ? pipelineQuery : datasetQuery;

  // placeholder data of another dataset, pipeline, language or state is not shown as this one's code
  const generated =
    query.data && query.data.dataset_id === target.dataset.id && query.data.language === language &&
    (query.data.pipeline_id ?? null) === (pipeline?.id ?? null) && (query.data.at ?? null) === viewed
      ? query.data
      : undefined;
  const editable = viewed === null;
  const edited = useDraft(draftKey(targetKey(target), language), generated?.code, editable);

  return { languages: languages.data ?? [], generated, error: query.error, sampled, editable, ...edited };
}
