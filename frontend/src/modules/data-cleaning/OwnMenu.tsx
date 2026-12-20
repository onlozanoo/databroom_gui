import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useOwnOperations } from "../../api/custom";
import type { OwnOperation } from "../../api/types";
import { definitionOf, type OwnDefinition } from "../../operations/own";
import styles from "./DataCleaningModule.module.css";

/**
 * "My operations": the ones of the project, then the ones of the library the project does not have yet, and "Create
 * macro" (``onCreate``; without it the dataset has no steps to make one).
 */
export function OwnMenu({ disabled, onChoose, onCreate }: {
  disabled: boolean;
  onChoose: (definition: OwnDefinition) => void;
  onCreate?: () => void;
}) {
  const { t } = useTranslation();
  const own = useOwnOperations().data;
  const project = own?.project ?? [];
  const library = (own?.library ?? []).filter((item) => !project.some((other) => other.name === item.name));
  const groups = [
    { id: "project", items: project },
    { id: "library", items: library },
  ].filter((group) => group.items.length > 0);

  const entry = (item: OwnOperation) => {
    const definition = definitionOf(item);
    return (
      <DropdownMenu.Item
        key={`${item.type}-${item.name}`}
        className={styles.menuItem}
        disabled={!definition}
        title={item.error ? t("own.problem", { message: item.error.message }) : item.description || undefined}
        onSelect={() => definition && onChoose(definition)}
      >
        {item.title}…
      </DropdownMenu.Item>
    );
  };

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className={styles.menuTrigger} disabled={disabled}>
        {t("own.menu")}
        <ChevronDown size={14} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={styles.menu} align="start" sideOffset={4}>
          {groups.length === 0 && <p className={styles.menuHint}>{t("own.menuEmpty")}</p>}
          {groups.map((group, index) => [
            index > 0 && <DropdownMenu.Separator key={`${group.id}-sep`} className={styles.menuSeparator} />,
            <DropdownMenu.Group key={group.id}>
              <DropdownMenu.Label className={styles.menuLabel}>{t(`own.group_${group.id}`)}</DropdownMenu.Label>
              {group.items.map(entry)}
            </DropdownMenu.Group>,
          ])}
          <DropdownMenu.Separator className={styles.menuSeparator} />
          <DropdownMenu.Item
            className={styles.menuItem}
            disabled={!onCreate}
            title={t(onCreate ? "own.macro.createHint" : "own.macro.needsSteps")}
            onSelect={onCreate}
          >
            {t("own.macro.create")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
