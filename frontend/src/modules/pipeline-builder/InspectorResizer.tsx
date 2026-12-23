import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";

import { useScale } from "../../theme/scale";
import { DEFAULT_INSPECTOR_WIDTH, MAX_INSPECTOR_WIDTH, MIN_INSPECTOR_WIDTH, useInspector } from "./inspectorSize";
import styles from "./PipelineBuilder.module.css";

const KEY_STEP = 16;

/** The edge of the selection panel: drag it, or use the arrows, Home (narrowest) and End (widest). */
export function InspectorResizer() {
  const { t } = useTranslation();
  const scale = useScale((state) => state.scale);
  const { width, set } = useInspector();
  const drag = useRef<{ x: number; from: number } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault(); // no text selection
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, from: width };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (drag.current) set({ width: drag.current.from + (drag.current.x - event.clientX) / scale });
  };
  const onDragEnd = () => {
    drag.current = null;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const next = {
      ArrowLeft: width + KEY_STEP,
      ArrowRight: width - KEY_STEP,
      Home: MIN_INSPECTOR_WIDTH,
      End: MAX_INSPECTOR_WIDTH,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    set({ width: next });
  };

  return (
    <div
      className={styles.resizer}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t("pipeline.resizePanel")}
      aria-valuenow={width}
      aria-valuemin={MIN_INSPECTOR_WIDTH}
      aria-valuemax={MAX_INSPECTOR_WIDTH}
      aria-valuetext={t("pipeline.panelWidth", { width })}
      title={t("pipeline.resizeHint")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onDragEnd}
      onLostPointerCapture={onDragEnd}
      onDoubleClick={() => set({ width: DEFAULT_INSPECTOR_WIDTH })}
      onKeyDown={onKeyDown}
    />
  );
}
