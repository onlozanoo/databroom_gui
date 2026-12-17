import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useOperations } from "../../api/queries";
import type { Operation } from "../../api/types";
import styles from "./DataCleaningModule.module.css";

function groupByCategory(operations: Operation[]): [string, Operation[]][] {
  const groups = new Map<string, Operation[]>();
  for (const operation of operations) {
    const group = groups.get(operation.category_label) ?? [];
    group.push(operation);
    groups.set(operation.category_label, group);
  }
  return [...groups.entries()];
}

export function DataCleaningModule() {
  const { t, i18n } = useTranslation();
  const operations = useOperations(i18n.language);
  const groups = useMemo(() => groupByCategory(operations.data ?? []), [operations.data]);

  return (
    <div className={styles.module}>
      <div className={styles.header}>
        <h1 className={styles.title}>{t("modules.dataCleaning.previewTitle")}</h1>
        {operations.data && (
          <span className={styles.count}>{t("modules.dataCleaning.count", { count: operations.data.length })}</span>
        )}
      </div>
      <p className={styles.intro}>{t("modules.dataCleaning.previewIntro")}</p>

      {operations.isPending && (
        <p role="status" className={styles.state}>
          {t("modules.dataCleaning.loading")}
        </p>
      )}
      {operations.isError && (
        <p role="alert" className={styles.error}>
          {t("modules.dataCleaning.error", { message: operations.error.message })}
        </p>
      )}

      <div className={styles.groups}>
        {groups.map(([category, items]) => (
          <section key={category} className={styles.group} aria-label={category}>
            <h2 className={styles.groupTitle}>
              {category} <span className={styles.groupCount}>{items.length}</span>
            </h2>
            <ul className={styles.list}>
              {items.map((operation) => (
                <li key={operation.name} className={styles.item}>
                  <code className={styles.name}>{operation.name}</code>
                  <span className={styles.summary}>{operation.summary}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
