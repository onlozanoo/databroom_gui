import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useChangeSource } from "../../api/datasets";
import type { DatasetEntry } from "../../api/types";
import { ChooseFileDialog } from "../../projects/bundleParts";
import buttons from "../../ui/buttons.module.css";

/** For a dataset whose file is not where it was: say where it is now. Its steps stay. */
export function ChangeSource({ dataset }: { dataset: DatasetEntry }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const change = useChangeSource();
  return (
    <>
      <p>{t("modules.dataCleaning.sourceMoved")}</p>
      <button type="button" className={buttons.button} onClick={() => setAsking(true)}>{t("bundles.chooseFile")}</button>
      {asking && (
        <ChooseFileDialog
          title={t("bundles.chooseFor", { name: dataset.name })}
          description={t("modules.dataCleaning.sourceMovedAll")}
          action={t("bundles.useFile")}
          pending={change.isPending}
          error={change.error}
          onCancel={() => setAsking(false)}
          onChoose={(file) => {
            // this goes away with the error, once the table is there
            change.run({ datasetId: dataset.id, path: file.path }).then(() => setAsking(false), () => undefined);
          }}
        />
      )}
    </>
  );
}
