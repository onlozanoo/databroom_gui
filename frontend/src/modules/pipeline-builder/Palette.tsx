import { Ban, ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import forms from "../../ui/forms.module.css";
import { HelpLink } from "../../wiki/HelpLink";
import { Breakable } from "./Breakable";
import { DRAG_TYPE } from "./Canvas";
import type { Entry, Family, PaletteItem } from "./families";
import styles from "./Palette.module.css";

interface PaletteProps {
  families: Family[];
  onAdd: (item: PaletteItem) => void;
}

/**
 * The nodes to add, one menu per family at the top of the canvas: by clicking (or Enter) or by dragging them to their
 * place. Each family explains itself under the pointer or the keyboard focus; the search looks in all of them.
 */
export function Palette({ families, onAdd }: PaletteProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Family["id"] | null>(null);
  const [search, setSearch] = useState("");
  const [tip, setTip] = useState<Family["id"] | null>(null);
  const [dragging, setDragging] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const tipBox = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const triggers = useRef<Partial<Record<Family["id"], HTMLButtonElement | null>>>({});
  const quiet = useRef(false); // the focus given back to a button does not open its help
  const id = useId();
  const wanted = search.trim().toLocaleLowerCase();
  const shown = wanted ? "results" : open;

  const matches = (entry: Entry) => `${entry.label} ${entry.name}`.toLocaleLowerCase().includes(wanted);
  const results = families
    .map((family) => ({ ...family, entries: family.entries.filter(matches) }))
    .filter((family) => family.entries.length);
  const family = families.find((item) => item.id === open);

  const close = useCallback(() => {
    setOpen(null);
    setSearch("");
    setDragging(false);
  }, []);
  /** Close, with the focus back where the panel was opened from. */
  const leave = () => {
    const from = wanted ? box.current : open ? triggers.current[open] : null;
    close();
    quiet.current = true;
    from?.focus();
    quiet.current = false;
  };

  useEffect(() => {
    if (!shown) return;
    const outside = (event: PointerEvent) => {
      if (!bar.current?.contains(event.target as Node)) close();
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [shown, close]);

  // the panel hangs under its button, moved left when it would not fit
  useLayoutEffect(() => {
    const place = () => {
      const node = panel.current;
      if (!node || !bar.current) return;
      // a button is positioned by the box of its family, and that one by the bar
      const from = shown && shown !== "results"
        ? triggers.current[shown]?.parentElement?.offsetLeft ?? 0
        : bar.current.clientWidth;
      node.style.left = `${Math.max(0, Math.min(from, bar.current.clientWidth - node.offsetWidth))}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [shown, wanted]);

  // the help too: it hangs under its button, moved left when it would not fit
  useLayoutEffect(() => {
    const node = tipBox.current;
    const family = node?.parentElement;
    if (!node || !family || !bar.current) return;
    node.style.left = `${Math.min(0, Math.max(-family.offsetLeft, bar.current.clientWidth - family.offsetLeft - node.offsetWidth))}px`;
  }, [tip, shown]);

  useLayoutEffect(() => {
    if (open) panel.current?.querySelector("button")?.focus();
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || (!tip && !shown)) return;
    event.preventDefault();
    event.stopPropagation();
    if (tip) setTip(null);
    if (shown) leave();
  };

  const drag = (item: PaletteItem) => (event: DragEvent) => {
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind: item.kind, name: item.name }));
    event.dataTransfer.effectAllowed = "copy";
    // out of the way of the drop, once the browser has taken the drag: hiding its source at once would cancel it
    window.setTimeout(() => setDragging(true));
  };

  const items = (entries: Entry[]) => (
    <ul className={styles.items}>
      {entries.map((entry) => (
        <li key={`${entry.kind} ${entry.name}`}>
          <button
            type="button"
            className={styles.item}
            title={entry.blocked ?? entry.hint}
            // it still can be pressed: then it says why not
            aria-disabled={entry.blocked ? true : undefined}
            draggable
            onDragStart={drag(entry)}
            onDragEnd={close}
            onClick={() => {
              leave();
              onAdd({ kind: entry.kind, name: entry.name });
            }}
          >
            {entry.blocked && <Ban size={12} aria-hidden="true" />}
            <Breakable text={entry.label} />
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <section
      ref={bar}
      className={styles.bar}
      aria-label={t("pipeline.palette")}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      {families.map(({ id: key, title, help, icon: Icon }) => (
        <div
          key={key}
          className={styles.family}
          onMouseEnter={() => setTip(key)}
          onMouseLeave={() => setTip(null)}
        >
          <button
            ref={(node) => {
              triggers.current[key] = node;
            }}
            type="button"
            className={styles.trigger}
            aria-expanded={shown === key}
            aria-controls={shown === key ? `${id}-panel` : undefined}
            aria-describedby={tip === key && !shown ? `${id}-tip` : undefined}
            onFocus={() => {
              if (!quiet.current) setTip(key);
            }}
            onBlur={() => setTip(null)}
            onClick={() => {
              setSearch("");
              setTip(null);
              setOpen((now) => (now === key ? null : key));
            }}
          >
            <Icon size={14} aria-hidden="true" />
            <span className={styles.name}>{title}</span>
            <ChevronDown className={styles.arrow} size={12} aria-hidden="true" />
          </button>
          {tip === key && !shown && (
            <div ref={tipBox} className={styles.tip}>
              <div id={`${id}-tip`} role="tooltip">
                <strong>{title}</strong>
                <span>{help}</span>
              </div>
            </div>
          )}
        </div>
      ))}
      <input
        ref={box}
        type="search"
        className={`${forms.input} ${styles.search}`}
        aria-label={t("pipeline.search")}
        placeholder={t("pipeline.search")}
        value={search}
        onChange={(event) => {
          setOpen(null);
          setSearch(event.target.value);
        }}
      />
      {shown && (
        <div
          ref={panel}
          id={`${id}-panel`}
          role="group"
          aria-label={family && !wanted ? family.title : t("pipeline.results")}
          className={`${styles.panel} ${dragging ? styles.dragging : ""}`}
        >
          {wanted ? (
            <>
              {!results.length && <p className={forms.hint}>{t("pipeline.noMatch")}</p>}
              {results.map((found) => (
                <div key={found.id}>
                  <h3 className={styles.heading}>{found.title}</h3>
                  {items(found.entries)}
                </div>
              ))}
            </>
          ) : family ? (
            <>
              <div className={styles.about}>
                <p className={styles.help}>{family.help}</p>
                <HelpLink topic={`menu.${family.id}`} about={family.title} />
              </div>
              {!family.entries.length && family.empty && <p className={forms.hint}>{family.empty.long}</p>}
              {items(family.entries)}
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
