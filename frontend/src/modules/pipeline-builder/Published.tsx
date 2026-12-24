/** The datasets of the project linked to a workflow, in the panel of a node. */
import { Link2, RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useSelectDataset } from "../../api/datasets";
import type { DatasetEntry } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { useLinkAbout, useRefreshLink, type LinkAbout } from "../../workspace/links";
import styles from "./PipelineBuilder.module.css";

/** Open a dataset in Data Cleaning. ``onOpened``: once it is the active one. */
export function useOpenDataset(onOpened?: () => void) {
  const navigate = useNavigate();
  const select = useSelectDataset();
  return {
    error: select.error,
    pending: select.isPending,
    open: async (id: string) => {
      try {
        await select.mutateAsync(id);
        onOpened?.();
        void navigate("/m/data-cleaning");
      } catch {
        // ``error`` says it
      }
    },
  };
}

/** The linked datasets of a node: those it makes, or the one a source reads (``reads``), each with its state. */
export function NodeDatasets({ workflow, node, reads, datasets }: {
  workflow: string; node: string; reads: DatasetEntry | undefined; datasets: DatasetEntry[];
}) {
  const { t } = useTranslation();
  const about = useLinkAbout();
  const linked = (items: DatasetEntry[]) => items.flatMap(({ id, name, ...rest }) => {
    const found = about({ id, name, ...rest });
    return found ? [{ id, name, about: found }] : [];
  });
  const made = linked(datasets).filter(({ about: { link } }) => link.workflow === workflow && link.node === node);
  const read = linked(reads ? [reads] : []);
  return (
    <>
      {read.length > 0 && <Linked title={t("links.ofSource")} items={read} />}
      {made.length > 0 && <Linked title={t("links.ofNode")} items={made} />}
    </>
  );
}

function Linked({ title, items }: { title: string; items: { id: string; name: string; about: LinkAbout }[] }) {
  const { t } = useTranslation();
  const refresh = useRefreshLink();
  const dataset = useOpenDataset();
  const failed = refresh.error ?? (dataset.error ? errorText(t, dataset.error) : null);
  return (
    <div className={styles.explained} role="group" aria-label={title}>
      <span className={forms.label}>{title}</span>
      <ul className={styles.made}>
        {items.map(({ id, name, about: { warns, text, canRefresh } }) => (
          <li key={id}>
            <button
              type="button"
              className={styles.madeName}
              aria-label={t("pipeline.openNamed", { name })}
              title={t("pipeline.openNamed", { name })}
              onClick={() => void dataset.open(id)}
            >
              {warns ? <TriangleAlert size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
              <span>{name}</span>
            </button>
            {canRefresh && (
              <button
                type="button"
                className={buttons.icon}
                aria-label={t("links.updateNamed", { name })}
                title={t("links.update")}
                disabled={refresh.pending !== null}
                onClick={() => refresh.run(id)}
              >
                <RefreshCw size={14} aria-hidden="true" />
              </button>
            )}
            <p className={warns ? styles.warning : forms.hint}>{text}</p>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className={forms.error}>{failed}</p>}
    </div>
  );
}
