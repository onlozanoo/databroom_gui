import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, FileUp, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import { useActiveDataset, useDatasetPreview } from "../../api/datasets";
import { useOperations } from "../../api/queries";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./DataCleaningModule.module.css";
import { DataTable } from "./DataTable";
import type { Operation } from "../../api/types";
import { OperationDialog } from "./OperationDialog";
import { menuGroups, type MenuId } from "./operations/menus";

const MENUS: MenuId[] = ["clean", "transform"];

export function DataCleaningModule() {
  const { t, i18n } = useTranslation();
  const dataset = useActiveDataset();
  const operations = useOperations(i18n.language);
  const preview = useDatasetPreview(dataset?.id);
  const show = useWorkspaceDialogs((state) => state.show);
  const [operation, setOperation] = useState<Operation | null>(null);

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
          {MENUS.map((menu) => {
            const groups = menuGroups(menu, operations.data ?? []);
            return (
              <DropdownMenu.Root key={menu}>
                <DropdownMenu.Trigger className={styles.menuTrigger} disabled={!ready || groups.length === 0}>
                  {t(`modules.dataCleaning.menu_${menu}`)}
                  <ChevronDown size={14} aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className={styles.menu} align="start" sideOffset={4}>
                    {groups.map((group, index) => [
                      index > 0 && <DropdownMenu.Separator key={`${group.category}-sep`} className={styles.menuSeparator} />,
                      <DropdownMenu.Group key={group.category}>
                        <DropdownMenu.Label className={styles.menuLabel}>{group.label}</DropdownMenu.Label>
                        {group.operations.map((operation) => (
                          <DropdownMenu.Item
                            key={operation.name}
                            className={styles.menuItem}
                            title={operation.description}
                            onSelect={() => setOperation(operation)}
                          >
                            {operation.title}…
                          </DropdownMenu.Item>
                        ))}
                      </DropdownMenu.Group>,
                    ])}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            );
          })}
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
