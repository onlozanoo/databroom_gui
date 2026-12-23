import { useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";

import type { Operation } from "../../api/types";
import type { WorkflowCatalog } from "../../api/workflows";
import { isOffered } from "../../operations/form";
import forms from "../../ui/forms.module.css";
import { DRAG_TYPE } from "./Canvas";
import styles from "./PipelineBuilder.module.css";

/** What can be put on the canvas. ``name``: the dataset of a source, the operation of a step. */
export interface PaletteItem {
  /** ``note``, ``markdown`` and ``group`` document the workflow: they compute nothing. */
  kind: "source" | "operation" | "combine" | "output" | "note" | "markdown" | "group";
  name: string;
}

interface Entry extends PaletteItem {
  label: string;
  hint?: string;
}

interface PaletteProps {
  catalog: WorkflowCatalog;
  operations: Operation[];
  datasets: string[];
  onAdd: (item: PaletteItem) => void;
}

/** The nodes to add: by clicking (or Enter) or by dragging them to their place. */
export function Palette({ catalog, operations, datasets, onAdd }: PaletteProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLocaleLowerCase();

  const steps = (kind: "operation" | "combine"): Entry[] => {
    const offered = new Set(catalog.nodes.find((item) => item.kind === kind)?.operations?.map((item) => item.name));
    return operations
      // the ones Data Cleaning offers: not the edits made by hand in its table
      .filter((operation) => offered.has(operation.name) && isOffered(operation))
      .map((operation) => ({ kind, name: operation.name, label: operation.title, hint: operation.summary }));
  };
  const groups: { id: string; title: string; entries: Entry[] }[] = [
    { id: "source", title: t("pipeline.groupSources"), entries: datasets.map((name) => ({ kind: "source", name, label: name })) },
    { id: "combine", title: t("pipeline.groupCombine"), entries: steps("combine") },
    { id: "output", title: t("pipeline.groupOutput"), entries: [{ kind: "output", name: "", label: t("pipeline.outputNode") }] },
    {
      id: "document",
      title: t("pipeline.groupDocument"),
      entries: (["note", "markdown", "group"] as const).map((kind) => ({ kind, name: "", label: t(`pipeline.${kind}`) })),
    },
    { id: "operation", title: t("pipeline.groupTransform"), entries: steps("operation") },
  ];
  const shown = groups.map((group) => ({
    ...group,
    entries: group.entries.filter((entry) => !wanted || `${entry.label} ${entry.name}`.toLocaleLowerCase().includes(wanted)),
  }));

  const drag = (item: PaletteItem) => (event: DragEvent) => {
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind: item.kind, name: item.name }));
    event.dataTransfer.effectAllowed = "copy";
  };

  return (
    <section className={styles.palette} aria-label={t("pipeline.palette")}>
      <input
        type="search"
        className={forms.input}
        aria-label={t("pipeline.search")}
        placeholder={t("pipeline.search")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className={styles.paletteList}>
        {shown.every((group) => !group.entries.length) && <p className={forms.hint}>{t("pipeline.noMatch")}</p>}
        {shown.map((group) => (group.entries.length || (group.id === "source" && !wanted)) ? (
          <div key={group.id}>
            <h3 className={styles.group}>{group.title}</h3>
            {!group.entries.length && <p className={forms.hint}>{t("pipeline.noDatasets")}</p>}
            <ul className={styles.items}>
              {group.entries.map((entry) => (
                <li key={entry.name || entry.kind}>
                  <button
                    type="button"
                    className={styles.item}
                    title={entry.hint}
                    draggable
                    onDragStart={drag(entry)}
                    onClick={() => onAdd({ kind: entry.kind, name: entry.name })}
                  >
                    {entry.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null)}
      </div>
    </section>
  );
}
