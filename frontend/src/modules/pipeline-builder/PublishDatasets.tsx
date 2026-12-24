/** The results of a run as datasets of the project: linked to the workflow, or a copy of what they are now. */
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { usePublishDatasets } from "../../api/published";
import type { WorkflowRun } from "../../api/workflowRuns";
import { usedText } from "../../parameters/values";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { useOpenDataset } from "./Published";
import { Chosen, type Destination, type Publishable } from "./publishable";
import styles from "./Results.module.css";

interface Made {
  checked: boolean;
  name: string;
  linked: boolean;
}

export function useDatasets({ workflow, run, items, onClose }: {
  workflow: string; run: WorkflowRun; items: Publishable[]; onClose: () => void;
}): Destination {
  const { t } = useTranslation();
  const publish = usePublishDatasets(workflow);
  const dataset = useOpenDataset(onClose);
  const given = (run.parameters ?? []).filter((item) => item.level === "run");
  const [wanted, setWanted] = useState<Record<string, Made>>(() => Object.fromEntries(
    // a step is there because it is selected: it is one more when there are results
    items.map(({ id, name, step }) => [id, { checked: !step || items.length === 1, name, linked: true }]),
  ));
  const change = (id: string, values: Partial<Made>) => {
    setWanted((all) => ({ ...all, [id]: { ...all[id], ...values } }));
    publish.reset();
  };
  const chosen = items.filter(({ id }) => wanted[id].checked);
  const state = publish.data;
  const made = state?.published.flatMap((id) => {
    const found = state.manifest.datasets.find((item) => item.id === id);
    return found ? [{ id, name: found.name, linked: Boolean(state.manifest.sources[found.source ?? ""]?.published) }] : [];
  });
  return {
    hint: t("pipeline.datasetsHint"),
    action: t(publish.isPending ? "pipeline.makingDatasets" : "pipeline.makeDatasets"),
    ready: chosen.length > 0 && chosen.every(({ id }) => wanted[id].name.trim()),
    pending: publish.isPending,
    error: publish.error ?? dataset.error,
    submit: async (partial) => {
      const datasets = chosen.map(({ id }) => ({ node: id, name: wanted[id].name.trim(), linked: wanted[id].linked }));
      await publish.mutateAsync({ run: run.run_id, datasets, partial }).catch(() => undefined); // ``error`` says it
    },
    fields: (
      <>
        <ul className={styles.outputs}>
          {items.map((item) => {
            const { checked, name, linked } = wanted[item.id];
            return (
              <li key={item.id}>
                <Chosen item={item} checked={checked} onChange={(value) => change(item.id, { checked: value })} />
                <input
                  className={forms.input}
                  aria-label={t("pipeline.datasetNameOf", { name: item.name })}
                  disabled={!checked}
                  value={name}
                  onChange={(event) => change(item.id, { name: event.target.value })}
                />
                <select
                  className={forms.input}
                  aria-label={t("pipeline.linkOf", { name: item.name })}
                  disabled={!checked}
                  value={linked ? "linked" : "independent"}
                  onChange={(event) => change(item.id, { linked: event.target.value === "linked" })}
                >
                  <option value="linked">{t("pipeline.linked")}</option>
                  <option value="independent">{t("pipeline.independent")}</option>
                </select>
              </li>
            );
          })}
        </ul>
        <p className={forms.hint}>{t("pipeline.linkedHint")}</p>
        {given.length > 0 && <p className={forms.hint}>{t("parameters.linkedValues", { values: usedText(t, given) })}</p>}
        <p className={forms.hint}>{t("pipeline.independentHint")}</p>
      </>
    ),
    done: made && (
      <>
        <p role="status">{t("pipeline.datasetsMade", { count: made.length })}</p>
        <ul className={styles.written}>
          {made.map(({ id, name, linked }) => (
            <li key={id}>
              <span>{name} · {t(linked ? "pipeline.linked" : "pipeline.independent")}</span>
              <button
                type="button"
                className={buttons.button}
                disabled={dataset.pending}
                aria-label={t("pipeline.openNamed", { name })}
                onClick={() => void dataset.open(id)}
              >
                {t("pipeline.openInCleaning")}
              </button>
            </li>
          ))}
        </ul>
      </>
    ),
  };
}
