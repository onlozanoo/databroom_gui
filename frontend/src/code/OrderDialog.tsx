import {
  closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type Announcements, type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical, Info } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ORDER_MODES, orderOf, useExportOrder, type OrderMode, type OrderPreference } from "../api/workflowCode";
import { HelpLink } from "../wiki/HelpLink";
import type { WorkflowDocument } from "../api/workflows";
import { errorText } from "../i18n/errors";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import styles from "./WorkflowCode.module.css";
import { choosing, moving, sameOrder } from "./exportOrder";
import { errorWithTitles, type Titles } from "./nodeTitle";

interface OrderDialogProps {
  document: WorkflowDocument;
  titles: Titles;
  /** Keeps the order; it can fail. */
  onSave: (preference: OrderPreference) => unknown;
  onClose: () => void;
}

/**
 * In which order a script writes the steps: the automatic one, that one with a choice where several steps could go, or
 * one made by hand. It never lets a step go before what it needs, and changes nothing of how the workflow runs.
 */
export function OrderDialog({ document, titles, onSave, onClose }: OrderDialogProps) {
  const { t } = useTranslation();
  const name = useId();
  const kept = orderOf(document);
  const [mode, setMode] = useState<OrderMode>(kept.order_mode);
  const [assisted, setAssisted] = useState(kept.order_mode === "assisted" ? kept.preferred_order : []);
  /** The order made by hand here; null: the one that was kept. */
  const [byHand, setByHand] = useState<string[] | null>(null);
  const [said, setSaid] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const dragging = useRef(false);

  const asked: OrderPreference = {
    order_mode: mode,
    preferred_order: mode === "automatic" ? [] : mode === "assisted" ? assisted
      : byHand ?? (kept.order_mode === "manual" ? kept.preferred_order : []),
  };
  const query = useExportOrder(document, asked);
  const order = query.data;
  const nodes = mode === "manual" && byHand ? byHand : order?.nodes ?? [];
  const there = new Set(document.definition.nodes.map((node) => node.id));
  const wanted: OrderPreference = {
    order_mode: mode, preferred_order: mode === "manual" ? nodes : asked.preferred_order.filter((id) => there.has(id)),
  };
  const names = (ids: string[]) => ids.map((id) => `“${titles(id)}”`).join(", ");
  const place = (id: string | number) => nodes.indexOf(String(id)) + 1;

  const change = (next: OrderMode) => {
    setSaid("");
    // by hand, it starts from the one on screen
    if (next === "manual" && byHand === null && kept.order_mode !== "manual") setByHand(order?.nodes ?? null);
    setMode(next);
  };
  /** Where a step ends when it is put in the place ``to`` (from 0), and why it goes no further. */
  const put = (id: string, to: number) => {
    const { nodes: made, stopped } = moving({ nodes, needs: order?.needs ?? {} }, id, to);
    return {
      made,
      where: t("steps.dnd.dropped", { title: titles(id), n: made.indexOf(id) + 1 }),
      why: stopped === null ? "" : t(order?.needs[id]?.includes(stopped) ? "flowCode.needsIt" : "flowCode.neededBy", {
        name: titles(id), other: titles(stopped),
      }),
    };
  };
  const move = (id: string, to: number) => {
    const { made, where, why } = put(id, to);
    setByHand(made);
    setSaid(made.indexOf(id) === nodes.indexOf(id) ? why : `${where} ${why}`.trim());
  };

  const save = async () => {
    setSaving(true);
    setFailure(null);
    try {
      await onSave(wanted);
      onClose();
    } catch (error) {
      setFailure(error);
      setSaving(false);
    }
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const left = useRef(false);
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      left.current = false;
      return t("steps.dnd.picked", { title: titles(String(active.id)), n: place(active.id) });
    },
    onDragOver: ({ active, over }) => {
      if (!left.current && over?.id === active.id) return undefined; // where it was picked up
      left.current = true;
      return over ? t("steps.dnd.over", { title: titles(String(active.id)), n: place(over.id) }) : t("steps.dnd.outside");
    },
    onDragEnd: ({ active, over }) => (over && over.id !== active.id ? put(String(active.id), place(over.id) - 1).where
      : t("steps.dnd.cancelled")),
    onDragCancel: () => t("steps.dnd.cancelled"),
  };
  const drop = ({ active, over }: DragEndEvent) => {
    dragging.current = false;
    if (!over || active.id === over.id) return;
    const { made, why } = put(String(active.id), place(over.id) - 1);
    setByHand(made);
    setSaid(why); // where it went is announced by the list
  };

  const changed = order?.changed && mode === kept.order_mode && byHand === null && sameOrder(asked, kept);
  const choices = nodes.filter((id) => order?.choices[id]?.length).length;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !dragging.current && onClose()} // Escape drops first what is being dragged
      title={t("flowCode.orderTitle")}
      help={<HelpLink topic="dialog.order" about={t("flowCode.orderTitle")} apart />}
      description={t("flowCode.orderIntro")}
      width={560}
      footer={(
        <>
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!order || query.isError || saving || sameOrder(wanted, kept)}
            onClick={() => void save()}
          >
            {t("flowCode.useOrder")}
          </button>
        </>
      )}
    >
      <fieldset className={styles.modes}>
        <legend className={forms.label}>{t("flowCode.orderHow")}</legend>
        {ORDER_MODES.map((item) => (
          <label key={item} className={styles.mode} data-chosen={item === mode || undefined}>
            <input type="radio" name={name} checked={item === mode} onChange={() => change(item)} />
            <span>
              <strong>{t(`flowCode.order_${item}`)}</strong>
              <small>{t(`flowCode.orderHelp_${item}`)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {changed && order && (
        <p className={styles.said}>
          <Info size={14} aria-hidden="true" />
          <span>
            {[
              t("flowCode.orderPutRight"),
              order.added.length ? t("flowCode.orderAdded", { names: names(order.added) }) : "",
              order.removed.length ? t("flowCode.orderRemoved", { count: order.removed.length }) : "",
              order.moved.length ? t("flowCode.orderMoved", { names: names(order.moved) }) : "",
            ].filter(Boolean).join(" ")}
          </span>
        </p>
      )}
      {query.isError ? (
        <p role="alert" className={forms.error}>{errorWithTitles(t, query.error, document, titles)}</p>
      ) : !order ? (
        <p role="status" className={forms.hint}>{t("common.loading")}</p>
      ) : mode === "manual" ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={() => {
            dragging.current = true;
          }}
          onDragCancel={() => {
            dragging.current = false;
          }}
          onDragEnd={drop}
          accessibility={{ announcements, screenReaderInstructions: { draggable: t("steps.dnd.instructions") } }}
        >
          <SortableContext items={nodes} strategy={verticalListSortingStrategy}>
            <ol className={styles.order} aria-label={t("flowCode.orderList")}>
              {nodes.map((id, index) => (
                <Movable key={id} id={id} title={titles(id)} index={index} count={nodes.length} onMove={(to) => move(id, to)} />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      ) : (
        <>
          {mode === "assisted" && !choices && <p className={forms.hint}>{t("flowCode.noChoices")}</p>}
          <ol className={styles.order} aria-label={t("flowCode.orderList")} aria-busy={query.isFetching}>
            {nodes.map((id, index) => (
              <li key={index} className={styles.placed}>
                <span className={styles.number} aria-hidden="true">{index + 1}</span>
                {mode === "assisted" && order.choices[id]?.length ? (
                  <select
                    className={`${forms.input} ${styles.choice}`}
                    aria-label={t("flowCode.choiceAt", { n: index + 1 })}
                    value={id}
                    onChange={(event) => setAssisted(choosing(nodes, assisted, index, event.target.value))}
                  >
                    {[id, ...order.choices[id]].map((other) => <option key={other} value={other}>{titles(other)}</option>)}
                  </select>
                ) : <span className={styles.placedName}>{titles(id)}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
      <p role="status" className={styles.moveSaid}>{said}</p>
      {failure !== null && <p role="alert" className={forms.error}>{errorText(t, failure)}</p>}
    </Dialog>
  );
}

function Movable({ id, title, index, count, onMove }: {
  id: string; title: string; index: number; count: number; onMove: (to: number) => void;
}) {
  const { t } = useTranslation();
  const sortable = useSortable({ id });
  return (
    <li
      ref={sortable.setNodeRef}
      className={sortable.isDragging ? `${styles.placed} ${styles.dragging}` : styles.placed}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
    >
      <button
        type="button"
        className={buttons.icon}
        aria-label={t("flowCode.moveStep", { n: index + 1, name: title })}
        title={t("steps.moveHint")}
        {...sortable.attributes}
        {...sortable.listeners}
      >
        <GripVertical size={14} aria-hidden="true" />
      </button>
      <span className={styles.number} aria-hidden="true">{index + 1}</span>
      <span className={styles.placedName}>{title}</span>
      <button type="button" className={buttons.icon} aria-label={t("pipeline.moveUp", { name: title })} disabled={index === 0} onClick={() => onMove(index - 1)}>
        <ArrowUp size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={buttons.icon}
        aria-label={t("pipeline.moveDown", { name: title })}
        disabled={index === count - 1}
        onClick={() => onMove(index + 1)}
      >
        <ArrowDown size={14} aria-hidden="true" />
      </button>
    </li>
  );
}
