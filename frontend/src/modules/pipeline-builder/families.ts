/** What can be put on the canvas, in the families of the menus over it and of its context menu. */
import type { TFunction } from "i18next";
import {
  CircleCheckBig, Database, GitBranch, ListOrdered, LogOut, Merge, SlidersHorizontal, StickyNote, UserRound, Variable, type LucideIcon,
} from "lucide-react";

import type { Operation, OwnOperation, OwnOperations, ProjectManifest } from "../../api/types";
import type { WorkflowCatalog } from "../../api/workflows";
import { hasForm, isOffered } from "../../operations/form";
import { definitionOf } from "../../operations/own";
import { measuresOf } from "./ValueSettings";

export interface PaletteItem {
  /** ``note``, ``markdown`` and ``group`` document the workflow: they compute nothing. ``snapshot``: a source with the
   *  data of one of the project's. */
  kind: "source" | "snapshot" | "operation" | "combine" | "validation" | "custom" | "subpipeline" | "value" | "if" | "switch" | "select" | "assert" | "output" | "note" | "markdown" | "group";
  /** The mode of a switch, the dataset of a source, the id of a snapshot, the operation of a step, the measure of a value, ``<scope>:<type>:<name>`` of one of the user's, or what a
   *  subpipeline is made from: ``pipeline:<id>`` or ``dataset:<id>``. */
  name: string;
}

export interface Entry extends PaletteItem {
  label: string;
  hint?: string;
}

export interface Family {
  id: "source" | "operation" | "combine" | "validation" | "custom" | "subpipeline" | "value" | "decision" | "output" | "document";
  title: string;
  help: string;
  icon: LucideIcon;
  entries: Entry[];
  /** What to say when it has none: in full, and in a menu. */
  empty?: { long: string; short: string };
}

/** What the project has to build a workflow with. */
export interface Available {
  catalog: WorkflowCatalog;
  operations: Operation[];
  manifest: ProjectManifest;
  own: OwnOperations | undefined;
}

const ownName = (item: OwnOperation) => `${item.scope}:${item.type}:${item.name}`;

/** The user's operation an item of the palette stands for. */
export const ownItem = (own: OwnOperations | undefined, name: string): OwnOperation | undefined =>
  [...(own?.project ?? []), ...(own?.library ?? [])].find((item) => ownName(item) === name);

/** Those of the project, and those of the library that it does not have; without the ones that cannot be used. */
function ownEntries(t: TFunction, own: OwnOperations | undefined): Entry[] {
  const project = own?.project ?? [];
  const library = (own?.library ?? []).filter((item) => !project.some((other) => other.type === item.type && other.name === item.name));
  return [...project, ...library].filter(definitionOf).map((item) => ({
    kind: "custom", name: ownName(item), label: item.title, hint: item.description || t(`own.in_${item.scope}`),
  }));
}

export function nodeFamilies(t: TFunction, { catalog, operations, manifest, own }: Available): Family[] {
  const steps = (kind: "operation" | "combine" | "validation"): Entry[] => {
    const offered = new Set(catalog.nodes.find((item) => item.kind === kind)?.operations?.map((item) => item.name));
    return operations
      // the ones Data Cleaning offers and the validations: not the edits made by hand in its table
      .filter((operation) => offered.has(operation.name) && (kind === "validation" ? hasForm : isOffered)(operation))
      .map((operation) => ({ kind, name: operation.name, label: operation.title, hint: operation.summary }));
  };
  const pipelines = manifest.pipelines.map((entry): Entry => ({
    kind: "subpipeline", name: `pipeline:${entry.id}`, label: entry.name ?? entry.path, hint: t("pipeline.savedPipelineHint"),
  }));
  const histories = manifest.datasets
    .filter((dataset) => dataset.steps.some((step) => step.enabled !== false))
    .map((dataset): Entry => ({
      kind: "subpipeline", name: `dataset:${dataset.id}`, label: t("pipeline.stepsOf", { name: dataset.name }),
      hint: t("pipeline.historyHint"),
    }));
  return [
    {
      id: "source", title: t("pipeline.groupSources"), help: t("pipeline.helpSources"), icon: Database,
      entries: [
        ...manifest.datasets.map(({ name }): Entry => ({ kind: "source", name, label: name, hint: t("pipeline.sourceHint") })),
        ...(manifest.snapshots ?? []).map((entry): Entry => ({
          kind: "snapshot", name: entry.id, label: t("pipeline.snapshotOf", { name: entry.name }), hint: t("pipeline.snapshotHint"),
        })),
      ],
      empty: { long: t("pipeline.noDatasets"), short: t("pipeline.noDatasetsShort") },
    },
    { id: "operation", title: t("pipeline.groupTransform"), help: t("pipeline.helpTransform"), icon: SlidersHorizontal, entries: steps("operation") },
    { id: "combine", title: t("pipeline.groupCombine"), help: t("pipeline.helpCombine"), icon: Merge, entries: steps("combine") },
    { id: "validation", title: t("pipeline.groupValidate"), help: t("pipeline.helpValidate"), icon: CircleCheckBig, entries: steps("validation") },
    {
      id: "custom", title: t("own.menu"), help: t("pipeline.helpOwn"), icon: UserRound, entries: ownEntries(t, own),
      empty: { long: t("pipeline.noOwn"), short: t("pipeline.noOwnShort") },
    },
    {
      id: "subpipeline", title: t("pipeline.groupSubpipelines"), help: t("pipeline.helpSubpipelines"), icon: ListOrdered,
      entries: [...pipelines, ...histories],
      empty: { long: t("pipeline.noSubpipelines"), short: t("pipeline.noSubpipelinesShort") },
    },
    {
      id: "value", title: t("pipeline.groupValues"), help: t("pipeline.helpValues"), icon: Variable,
      entries: measuresOf(catalog).map(({ name }) => ({
        kind: "value", name, label: t(`pipeline.measure_${name}`), hint: t(`pipeline.measureHelp_${name}`),
      })),
    },
    {
      id: "decision", title: t("flow.group"), help: t("flow.help"), icon: GitBranch,
      entries: (["if", "switch value", "switch conditions", "select", "assert"] as const).flatMap((item): Entry[] => {
        const [kind, name = ""] = item.split(" ") as ["if" | "switch" | "select" | "assert", string?];
        const words = name ? `${kind}_${name}` : kind;
        return catalog.nodes.some((node) => node.kind === kind)
          ? [{ kind, name, label: t(`flow.add_${words}`), hint: t(`flow.addHint_${words}`) }] : [];
      }),
    },
    {
      id: "output", title: t("pipeline.groupOutput"), help: t("pipeline.helpOutput"), icon: LogOut,
      entries: [{ kind: "output", name: "", label: t("pipeline.outputNode"), hint: t("pipeline.outputHint") }],
    },
    {
      id: "document", title: t("pipeline.groupDocument"), help: t("pipeline.helpDocument"), icon: StickyNote,
      entries: (["note", "markdown", "group"] as const).map(
        (kind) => ({ kind, name: "", label: t(`pipeline.${kind}`), hint: t(kind === "group" ? "pipeline.groupFrameHint" : `pipeline.${kind}Hint`) }),
      ),
    },
  ];
}
