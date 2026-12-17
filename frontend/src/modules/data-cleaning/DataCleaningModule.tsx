import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, FileUp, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import { useActiveDataset, useDatasetPreview } from "../../api/datasets";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./DataCleaningModule.module.css";
import { DataTable } from "./DataTable";
import { MENUS, OperationDialog, type OperationId } from "./OperationDialog";

export function DataCleaningModule() {
  const { t } = useTranslation();
  const dataset = useActiveDataset();
  const preview = useDatasetPreview(dataset?.id);
  const show = useWorkspaceDialogs((state) => state.show);
  const [operation, setOperation] = useState<OperationId | null>(null);

  if (!dataset) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.title}>{t("modules.dataCleaning.emptyTitle")}</div>
        <p className={styles.intro}>{t("modules.dataCleaning.emptyBody")}</p>
        <button type="button" className={`${buttons.primary} ${buttons.large}`} onClick={() => show({ kind: "import" })}>
          <FileUp size={16} aria-hidden="true" />
          {t("datasets.import")}
        </button>
      </div>
    );
  }

  const ready = preview.isSuccess && preview.data.dataset_id === dataset.id;

  return (
    <div className={styles.module}>
      <div className={styles.header}>
        <h1 className={styles.title}>{dataset.name}</h1>
        <div className={styles.toolbar} role="toolbar" aria-label={t("modules.dataCleaning.toolbar")}>
          <button type="button" className={styles.menuTrigger} onClick={() => show({ kind: "import" })}>
            <FileUp size={14} aria-hidden="true" />
            {t("modules.dataCleaning.menuImport")}
          </button>
          {MENUS.map((menu) => (
            <DropdownMenu.Root key={menu.id}>
              <DropdownMenu.Trigger className={styles.menuTrigger} disabled={!ready}>
                {t(`modules.dataCleaning.menu_${menu.id}`)}
                <ChevronDown size={14} aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className={styles.menu} align="start" sideOffset={4}>
                  {menu.operations.map((id) => (
                    <DropdownMenu.Item key={id} className={styles.menuItem} onSelect={() => setOperation(id)}>
                      {t(`operations.${id}.title`)}…
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          ))}
        </div>
      </div>

      {preview.isFetching && !ready && (
        <p role="status" className={styles.state}>
          <LoaderCircle size={14} aria-hidden="true" /> {t("modules.dataCleaning.loadingData")}
        </p>
      )}
      {preview.isError && (
        <div role="alert" className={styles.problem}>
          <p className={styles.problemTitle}>{t("modules.dataCleaning.loadError")}</p>
          <p>{errorText(t, preview.error)}</p>
          {preview.error instanceof ApiError && preview.error.path && (
            <p className={styles.problemPath}>{preview.error.path}</p>
          )}
        </div>
      )}
      {ready && <DataTable key={dataset.id} preview={preview.data} revision={preview.dataUpdatedAt} />}

      {operation && ready && (
        <OperationDialog
          operation={operation}
          dataset={dataset}
          columns={preview.data.columns}
          onClose={() => setOperation(null)}
        />
      )}
    </div>
  );
}
