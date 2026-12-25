/**
 * The context menu of the canvas: the nodes of the menus over it, inserted where it is opened. It opens on the empty
 * canvas and on the frame of a group; everything else keeps the browser's own menu.
 */
import * as ContextMenu from "@radix-ui/react-context-menu";
import { Ban, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import menu from "../../ui/menu.module.css";
import styles from "./Canvas.module.css";
import type { Family, PaletteItem } from "./families";

/** Whether a right click on ``target`` asks to insert something there. */
export function insertsAt(target: Element): boolean {
  return Boolean(target.closest(".react-flow__pane"))
    && !target.closest(".react-flow__node:not(.react-flow__node-group), .react-flow__edge");
}

interface CanvasMenuProps {
  families: Family[];
  onPick: (item: PaletteItem) => void;
  /** Where the focus goes when the menu closes. */
  onClose: () => void;
  /** What it opens over. It stops the events of what keeps the browser's menu before they get here. */
  children: ReactNode;
}

export function CanvasMenu({ families, onPick, onClose, children }: CanvasMenuProps) {
  const { t } = useTranslation();
  const entries = (family: Family): ReactNode => family.entries.map((entry) => (
    <ContextMenu.Item
      key={`${entry.kind} ${entry.name}`}
      className={entry.blocked ? `${menu.item} ${styles.blocked}` : menu.item}
      title={entry.blocked ?? entry.hint}
      // it still can be chosen: then it says why not
      aria-disabled={entry.blocked ? true : undefined}
      onSelect={() => onPick({ kind: entry.kind, name: entry.name })}
    >
      {entry.label}
      {entry.blocked && <Ban size={12} aria-hidden="true" className={menu.more} />}
    </ContextMenu.Item>
  ));
  // not modal: the page is not hidden from screen readers while it holds what can take the focus
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>
        <div className={styles.area}>{children}</div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={menu.menu}
          aria-label={t("pipeline.insertHere")}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onClose();
          }}
        >
          {families.map((family) => (family.id === "output" ? entries(family) : (
            <ContextMenu.Sub key={family.id}>
              <ContextMenu.SubTrigger className={menu.item}>
                {family.title}
                <ChevronRight size={14} aria-hidden="true" className={menu.more} />
              </ContextMenu.SubTrigger>
              <ContextMenu.Portal>
                <ContextMenu.SubContent className={menu.menu} collisionPadding={8}>
                  {entries(family)}
                  {!family.entries.length && family.empty && (
                    <ContextMenu.Item className={menu.item} disabled>{family.empty.short}</ContextMenu.Item>
                  )}
                </ContextMenu.SubContent>
              </ContextMenu.Portal>
            </ContextMenu.Sub>
          )))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
