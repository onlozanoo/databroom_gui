import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Blocks, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import { findModule, MODULES } from "../modules/registry";
import styles from "./ModuleMenu.module.css";

/**
 * The module in use, as a button that drops the list of modules over the screen. The one under the pointer (or
 * reached with the arrows) is described at the foot of the list, in a place of its own, so the list never moves.
 */
export function ModuleMenu() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { moduleId } = useParams();
  const id = useId();
  const active = findModule(moduleId);
  const [pointed, setPointed] = useState<string | null>(null);
  const described = findModule(pointed ?? undefined) ?? active;
  const Icon = active?.icon ?? Blocks;

  return (
    <DropdownMenu.Root modal={false} onOpenChange={() => setPointed(null)}>
      <DropdownMenu.Trigger
        className={styles.trigger}
        aria-label={active ? t("topbar.moduleInUse", { module: t(active.titleKey) }) : undefined}
      >
        <Icon size={16} aria-hidden="true" />
        <span>{t(active?.titleKey ?? "topbar.modules")}</span>
        <ChevronDown size={14} className={styles.chevron} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={styles.content} align="start" sideOffset={8} aria-label={t("topbar.modules")}>
          {MODULES.map((module) => (
            <DropdownMenu.Item
              key={module.id}
              className={module === active ? `${styles.item} ${styles.active}` : styles.item}
              aria-current={module === active ? "page" : undefined}
              aria-describedby={`${id}-${module.id}`}
              // the pointer over an item gives it the focus, as the arrows do
              onFocus={() => setPointed(module.id)}
              onBlur={() => setPointed(null)}
              onSelect={() => navigate(`/m/${module.id}`)}
            >
              <span className={styles.logo}>
                <module.icon size={20} aria-hidden="true" />
              </span>
              {t(module.titleKey)}
              <span id={`${id}-${module.id}`} hidden>
                {t(module.descriptionKey)}
              </span>
            </DropdownMenu.Item>
          ))}
          {/* for the eyes only: each item already carries its description */}
          <div className={styles.description} aria-hidden="true" data-testid="module-description">
            {described && (
              <>
                <strong>{t(described.titleKey)}</strong>
                {t(described.descriptionKey)}
              </>
            )}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
