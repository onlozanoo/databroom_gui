import * as RadixDialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { rem } from "../theme/scale";
import buttons from "./buttons.module.css";
import styles from "./Dialog.module.css";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Beside the title: where it is explained (``HelpLink``). */
  help?: ReactNode;
  /** In px at 100 % (it follows the size of the interface). */
  width?: number;
  /** What had the focus before a dialog that this one replaces (``currentOpener`` when that one opened). */
  opener?: HTMLElement | null;
  /** What takes the focus when it opens (else ``autoFocus`` or the first control). Needed when a menu opens it: the menu,
   *  still closing, takes the focus back from an ``autoFocus`` field. */
  initialFocus?: RefObject<HTMLElement | null>;
}

/** What has the focus when a dialog opens; for an item of a menu, which closes, the button of the menu. */
export function currentOpener(): HTMLElement | null {
  const focused = document.activeElement as HTMLElement | null;
  const button = focused?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  return button ? document.getElementById(button) : focused;
}

/**
 * Modal with focus trap, Esc to close and focus restored to what opened it (DESIGN_GUIDE section 7). Rendered only while
 * it is open: Radix gives the focus back to its own Trigger alone, which these dialogs do not have.
 */
export function Dialog({
  open, onOpenChange, title, description, children, footer, help, width = 520, opener: given, initialFocus,
}: DialogProps) {
  const { t } = useTranslation();
  const [opener] = useState(() => (given === undefined ? currentOpener() : given));
  const giveFocusBack = (event: Event) => {
    event.preventDefault();
    // something else may have it already: the dialog that replaces this one
    if (!document.activeElement || document.activeElement === document.body) opener?.focus({ preventScroll: true });
  };
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={styles.overlay} />
        <RadixDialog.Content
          className={styles.content}
          style={{ width: `min(${rem(width)}, calc(100vw - ${rem(32)}))` }}
          onOpenAutoFocus={(event) => {
            if (!initialFocus?.current) return;
            event.preventDefault();
            initialFocus.current.focus();
          }}
          onCloseAutoFocus={giveFocusBack}
        >
          <div className={styles.header}>
            <RadixDialog.Title className={styles.title}>{title}</RadixDialog.Title>
            {help && <span className={styles.help}>{help}</span>}
            <RadixDialog.Close className={buttons.icon} aria-label={t("common.close")}>
              <X size={16} aria-hidden="true" />
            </RadixDialog.Close>
          </div>
          {description ? (
            <RadixDialog.Description className={styles.description}>{description}</RadixDialog.Description>
          ) : (
            <RadixDialog.Description className="visually-hidden">{title}</RadixDialog.Description>
          )}
          <div className={styles.body}>{children}</div>
          {footer && <div className={styles.footer}>{footer}</div>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
