import { AlertTriangle, CheckCircle2, LoaderCircle, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";

import styles from "./EdgeNotice.module.css";

/** Leaving the box for less than this (a corner cut with the pointer) does not close it. */
const LEAVE_MS = 200;

export type NoticeState = "running" | "done" | "failed";
const STATE_ICONS: Record<NoticeState, LucideIcon> = { running: LoaderCircle, done: CheckCircle2, failed: AlertTriangle };

interface EdgeNoticeProps {
  /** Name of the box. */
  name: string;
  /** What the notice says, in short: the name of its tab. */
  summary: string;
  icon: LucideIcon;
  /** What the notice's action is doing or how it ended: marked on the tab, which is all that shows most of the time. */
  state?: NoticeState;
  /** The state in words, told to screen readers when it changes, with the box closed too. */
  status?: string;
  /** ``close`` gives the focus back to the tab: before something else (a dialog) takes it. */
  children: (close: () => void) => ReactNode;
}

/**
 * A notice that takes no room from the content: a tab at the right edge with an icon, which comes out a little under
 * the pointer. A click (or Enter) opens its box over the content; it closes when the pointer leaves it, with Escape,
 * when the focus goes elsewhere, or with a press outside (touch screens have no pointer that leaves).
 */
export function EdgeNotice({ name, summary, icon: Icon, state, status, children }: EdgeNoticeProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const tab = useRef<HTMLButtonElement>(null);
  const leaving = useRef<number | undefined>(undefined);
  const id = useId();
  const StateIcon = state && STATE_ICONS[state];

  const close = () => {
    tab.current?.focus({ preventScroll: true });
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    // on the window: the focus is on the page after a press on a button that is then disabled
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      tab.current?.focus({ preventScroll: true });
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(leaving.current);
    };
  }, [open]);

  const onPointerLeave = (event: PointerEvent) => {
    if (event.pointerType === "touch") return; // it "leaves" with every tap
    window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(() => setOpen(false), LEAVE_MS);
  };
  const onBlur = (event: FocusEvent) => {
    // no next element: the window lost the focus, or the button pressed was disabled
    if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
  };

  return (
    <div
      ref={root}
      className={open ? `${styles.edge} ${styles.open}` : styles.edge}
      onPointerEnter={() => window.clearTimeout(leaving.current)}
      onPointerLeave={onPointerLeave}
      onBlur={onBlur}
    >
      <button
        ref={tab}
        type="button"
        className={styles.tab}
        aria-label={summary}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={open ? undefined : summary}
        onClick={() => setOpen(!open)}
      >
        <Icon size={16} aria-hidden="true" />
        {StateIcon && <StateIcon size={12} className={styles[state]} aria-hidden="true" data-state={state} />}
      </button>
      {open && (
        <section id={id} className={styles.box} aria-label={name}>
          {children(close)}
        </section>
      )}
      <span role="status" className="visually-hidden">
        {status}
      </span>
    </div>
  );
}
