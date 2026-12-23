/** What can be put on the canvas, in the families of the menus over it and of its context menu. */
import type { TFunction } from "i18next";
import { Database, LogOut, Merge, SlidersHorizontal, StickyNote, type LucideIcon } from "lucide-react";

import type { Operation } from "../../api/types";
import type { WorkflowCatalog } from "../../api/workflows";
import { isOffered } from "../../operations/form";

/** ``name``: the dataset of a source, the operation of a step. */
export interface PaletteItem {
  /** ``note``, ``markdown`` and ``group`` document the workflow: they compute nothing. */
  kind: "source" | "operation" | "combine" | "output" | "note" | "markdown" | "group";
  name: string;
}

export interface Entry extends PaletteItem {
  label: string;
  hint?: string;
}

export interface Family {
  id: "source" | "operation" | "combine" | "output" | "document";
  title: string;
  help: string;
  icon: LucideIcon;
  entries: Entry[];
}

export function nodeFamilies(
  t: TFunction, catalog: WorkflowCatalog, operations: Operation[], datasets: string[],
): Family[] {
  const steps = (kind: "operation" | "combine"): Entry[] => {
    const offered = new Set(catalog.nodes.find((item) => item.kind === kind)?.operations?.map((item) => item.name));
    return operations
      // the ones Data Cleaning offers: not the edits made by hand in its table
      .filter((operation) => offered.has(operation.name) && isOffered(operation))
      .map((operation) => ({ kind, name: operation.name, label: operation.title, hint: operation.summary }));
  };
  return [
    {
      id: "source", title: t("pipeline.groupSources"), help: t("pipeline.helpSources"), icon: Database,
      entries: datasets.map((name) => ({ kind: "source", name, label: name, hint: t("pipeline.sourceHint") })),
    },
    { id: "operation", title: t("pipeline.groupTransform"), help: t("pipeline.helpTransform"), icon: SlidersHorizontal, entries: steps("operation") },
    { id: "combine", title: t("pipeline.groupCombine"), help: t("pipeline.helpCombine"), icon: Merge, entries: steps("combine") },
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
