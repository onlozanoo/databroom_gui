import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";

import { useScale } from "../theme/scale";
import { DEFAULT_GUIDE_WIDTH, MAX_GUIDE_WIDTH, MIN_GUIDE_WIDTH, useGuide } from "./store";
import styles from "./Wiki.module.css";

const KEY_STEP = 16;

/** The edge of the guide: drag it, or use the arrows, Home (narrowest) and End (widest). */
export function GuideResizer() {
  const { t } = useTranslation();
  const scale = useScale((state) => state.scale);
  const width = useGuide((state) => state.width);
  const setWidth = useGuide((state) => state.setWidth);
  const drag = useRef<{ x: number; from: number } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault(); // no text selection
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, from: width };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (drag.current) setWidth(drag.current.from + (event.clientX - drag.current.x) / scale);
  };
  const onDragEnd = () => {
    drag.current = null;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const next = {
      ArrowLeft: width - KEY_STEP,
      ArrowRight: width + KEY_STEP,
      Home: MIN_GUIDE_WIDTH,
      End: MAX_GUIDE_WIDTH,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setWidth(next);
  };

  return (
    <div
      className={styles.resizer}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t("guide.resize")}
      aria-valuenow={width}
      aria-valuemin={MIN_GUIDE_WIDTH}
      aria-valuemax={MAX_GUIDE_WIDTH}
      aria-valuetext={t("guide.width", { width })}
      title={t("guide.resizeHint")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onDragEnd}
      onLostPointerCapture={onDragEnd}
      onDoubleClick={() => setWidth(DEFAULT_GUIDE_WIDTH)}
      onKeyDown={onKeyDown}
    />
  );
}
