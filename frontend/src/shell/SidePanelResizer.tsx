import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";

import { rem, useScale } from "../theme/scale";
import styles from "./SidePanel.module.css";
import { clampPanelWidth, DEFAULT_PANEL_WIDTH, maxPanelWidth, MIN_PANEL_WIDTH, useSidePanel } from "./panelWidth";

export const SIDE_PANEL_ID = "workspace-panel";
const KEY_STEP = 16;

/**
 * The edge between the workspace panel and the module: dragging it changes the width of the panel, a double click
 * gives back the original one. With the keyboard: arrows, Home (narrowest) and End (widest).
 *
 * While it is dragged only the shell's ``--sidepanel-width`` changes: the module is laid out again, not rendered.
 */
export function SidePanelResizer() {
  const { t } = useTranslation();
  const scale = useScale((state) => state.scale);
  const width = useSidePanel((state) => state.width);
  const setWidth = useSidePanel((state) => state.setWidth);
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; from: number; width: number } | null>(null);

  const show = (value: number) => handle.current?.parentElement?.style.setProperty("--sidepanel-width", rem(value));
  useLayoutEffect(() => show(width), [width]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault(); // no text selection; it takes the focus instead, for the arrows
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const from = clampPanelWidth(width, scale);
    drag.current = { x: event.clientX, from, width: from };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current.width = clampPanelWidth(drag.current.from + (event.clientX - drag.current.x) / scale, scale);
    show(drag.current.width);
  };

  const onDragEnd = () => {
    const ended = drag.current;
    drag.current = null;
    if (ended && ended.width !== ended.from) setWidth(ended.width);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = clampPanelWidth(width, scale);
    const next = {
      ArrowLeft: current - KEY_STEP,
      ArrowRight: current + KEY_STEP,
      Home: MIN_PANEL_WIDTH,
      End: maxPanelWidth(scale),
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setWidth(clampPanelWidth(next, scale));
  };

  const shown = clampPanelWidth(width, scale);
  return (
    <div
      ref={handle}
      className={styles.resizer}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t("workspace.resize")}
      aria-controls={SIDE_PANEL_ID}
      aria-valuenow={shown}
      aria-valuemin={MIN_PANEL_WIDTH}
      aria-valuemax={maxPanelWidth(scale)}
      aria-valuetext={t("workspace.width", { width: shown })}
      title={t("workspace.resizeHint")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onDragEnd}
      onLostPointerCapture={onDragEnd}
      onDoubleClick={() => setWidth(DEFAULT_PANEL_WIDTH)}
      onKeyDown={onKeyDown}
    />
  );
}
