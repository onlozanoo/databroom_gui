import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { WorkflowNode } from "../../api/workflows";
import { ChooseFileDialog } from "../../projects/bundleParts";
import buttons from "../../ui/buttons.module.css";
import forms from "../../ui/forms.module.css";
import { ownFile } from "./nodeText";

/** The file of a source that is not a dataset of the project, and how to choose another one. */
export function SourceFile({ node, onChoose }: { node: WorkflowNode; onChoose: (path: string, fileType: string) => void }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const path = ownFile(node);
  const name = String(node.config.source ?? "");
  return (
    <div className={forms.field}>
      {path && (
        <>
          <span className={forms.label}>{t("pipeline.ownFile")}</span>
          <span className={`${forms.hint} ${forms.path}`}>{path}</span>
        </>
      )}
      <div>
        <button type="button" className={buttons.button} onClick={() => setAsking(true)}>
          {t(path ? "bundles.chooseAnother" : "bundles.chooseFile")}
        </button>
      </div>
      {asking && (
        <ChooseFileDialog
          title={t("bundles.chooseFor", { name })}
          description={path && t("bundles.itReads", { path })}
          action={t("bundles.useFile")}
          onCancel={() => setAsking(false)}
          onChoose={(file) => {
            setAsking(false);
            onChoose(file.path, file.file_type);
          }}
        />
      )}
    </div>
  );
}
