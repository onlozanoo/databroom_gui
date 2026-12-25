/** The settings of the nodes that choose which branch runs: ``if`` and ``switch``. */
import {
  closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type Announcements, type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical, Plus, TriangleAlert, Variable, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { ParameterType, Scalar } from "../../api/parameters";
import type { WorkflowDocument, WorkflowGraph, WorkflowNode } from "../../api/workflows";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { TextField } from "../../ui/TextField";
import { BindingDialog, BoundValue, type NodeValues } from "./Bindings";
import {
  bindingType, casePort, casesOf, DATUM, neededNames, newCaseId, OTHER, readValues, SWITCH_MODES, switchMode, toConditions,
  toValues, type Case, type Reconfigure, type SwitchMode,
} from "./decisions";
import styles from "./DecisionSettings.module.css";
import { MODE_ICONS } from "./modes";
import { caseText, outputText, type NodeText } from "./nodeText";
import panel from "./PipelineBuilder.module.css";

/** A text that is checked before it is kept: a refused one stays on screen, with what is wrong with it. */
export function CheckedText({ label, value, hint, against, code = true, rows = 2, onSave, onRefused }: {
  label: string;
  value: string;
  hint?: string;
  /** What it is checked with, such as a type: a refused text is tried again when this changes. */
  against?: string;
  /** It is an expression, and not words. */
  code?: boolean;
  rows?: number;
  onSave: (text: string) => Promise<string | null>;
  /** One refused after the field was gone. */
  onRefused: (message: string) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    setDraft(value);
    setRefused(null);
  }, [value]);
  const mounted = useRef(true);
  /** What is being checked, or was refused: it is not asked again until it changes. */
  const tried = useRef<string | null>(null);
  const commit = () => {
    const text = draft.trim();
    if (text === value.trim()) {
      tried.current = null;
      return setRefused(null);
    }
    if (text === tried.current) return;
    tried.current = text;
    void onSave(text).then((message) => {
      if (tried.current === text && !message) tried.current = null;
      if (!message) return;
      if (mounted.current) setRefused(message);
      else onRefused(message);
    });
  };
  // the field can go without losing the focus first: another thing gets selected
  const leave = useRef(commit);
  leave.current = commit;
  useEffect(() => {
    if (!refused) return;
    tried.current = null;
    leave.current();
    // only when it changes: ``refused`` is what there was then
  }, [against]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      leave.current();
    };
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && (event.key === "Enter" || event.key.toLowerCase() === "s")) commit();
  };
  return (
    <div className={forms.field}>
      <label className={forms.label} htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className={code ? `${forms.input} ${styles.code}` : `${forms.input} ${styles.text}`}
        rows={rows}
        spellCheck={!code && undefined}
        value={draft}
        aria-invalid={refused ? true : undefined}
        aria-describedby={[hint ? `${id}-hint` : "", refused ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      {hint && <p id={`${id}-hint`} className={forms.hint}>{hint}</p>}
      {refused && <p id={`${id}-error`} role="alert" className={panel.refused}>{refused}</p>}
    </div>
  );
}

/** The values that a node cannot do without: those of the names of its conditions, or what a ``switch`` looks at. */
export function NeededValues({ values, title, hint, labels = {} }: {
  values: NodeValues;
  title: string;
  hint?: string;
  /** What a value is called, when it is not by its name. */
  labels?: Record<string, string>;
}) {
  const { t } = useTranslation();
  const [asked, setAsked] = useState<string | null>(null);
  const { node, takes } = values;
  const names = neededNames(node, takes);
  if (!names.length) return null;
  return (
    <div className={`${panel.explained} ${panel.names}`} role="group" aria-label={title}>
      <span className={forms.label}>{title}</span>
      {names.map((name) => {
        const source = node.bindings?.[name];
        const label = labels[name] ?? name;
        return source ? (
          <BoundValue key={name} values={values} target={name} label={label} source={source} needed onChange={() => setAsked(name)} />
        ) : (
          <p key={name} className={panel.suggestion}>
            <span className={panel.warning}>{labels[name] ? t("flow.datumMissing") : t("flow.nameMissing", { name })}</span>
            <button type="button" className={buttons.button} aria-label={t("flow.giveValueTo", { name: label })} onClick={() => setAsked(name)}>
              <Variable size={14} aria-hidden="true" />
              {t("flow.giveValue")}
            </button>
          </p>
        );
      })}
      {hint && <p className={forms.hint}>{hint}</p>}
      {asked && <BindingDialog values={values} target={asked} label={labels[asked]} onClose={() => setAsked(null)} />}
    </div>
  );
}

/** Where the table goes when an output is chosen. */
function goesTo(document: WorkflowDocument, node: WorkflowNode, port: string, describe: (node: WorkflowNode) => NodeText): string[] {
  const ids = document.definition.edges.filter((edge) => edge.from.node === node.id && edge.from.port === port).map((edge) => edge.to.node);
  return document.definition.nodes.filter((item) => ids.includes(item.id)).map((item) => describe(item).title);
}

function Destination({ values, port }: { values: NodeValues; port: string }) {
  const { t } = useTranslation();
  const names = goesTo(values.document, values.node, port, values.describe);
  return <span className={forms.hint}>{names.length ? t("flow.goesTo", { names: names.join(", ") }) : t("flow.goesNowhere")}</span>;
}

/** The outputs of a node and what follows each one. */
export function Outputs({ values, ports }: { values: NodeValues; ports: string[] }) {
  const { t } = useTranslation();
  return (
    <div className={panel.explained} role="group" aria-label={t("flow.outputs")}>
      <span className={forms.label}>{t("flow.outputs")}</span>
      <ul className={styles.outputs}>
        {ports.map((port) => (
          <li key={port}>
            <strong>{outputText(t, values.node, port)}</strong> <Destination values={values} port={port} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function IfSettings({ values }: { values: NodeValues }) {
  const { t } = useTranslation();
  const { node, settings } = values;
  return (
    <>
      <CheckedText
        key={node.id}
        label={t("flow.condition")}
        value={String(node.config.condition ?? "")}
        hint={t("flow.conditionHint")}
        onSave={(condition) => settings((now) => ({ config: { ...now.config, condition } }))}
        onRefused={values.onRefused}
      />
      <NeededValues values={values} title={t("flow.valuesTitle")} />
      <Outputs values={values} ports={["true", "false"]} />
    </>
  );
}

/** What a case of a ``switch`` is worth in its list. */
interface CaseProps {
  values: NodeValues;
  item: Case;
  index: number;
  count: number;
  onChange: (change: (item: Case) => Case) => Promise<string | null>;
  onRemove: () => void;
}

function CaseBody({ values, item, index, onChange, onRemove, count, tools, children }: CaseProps & { tools?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation();
  const name = caseText(t, values.node, item.id);
  return (
    <>
      <div className={styles.caseHeader}>
        {tools}
        <strong className={styles.caseName}>{name}</strong>
        <button
          type="button"
          className={buttons.icon}
          aria-label={t("flow.removeCase", { name })}
          title={count > 1 ? t("flow.removeCaseHint") : t("flow.lastCase")}
          disabled={count < 2}
          onClick={onRemove}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      {children}
      <TextField
        label={t("flow.caseLabel", { number: index + 1 })}
        value={item.label ?? ""}
        onCommit={(text) => void onChange(({ label: _, ...rest }) => (text.trim() ? { ...rest, label: text.trim() } : rest))}
      />
      <Destination values={values} port={casePort(item.id)} />
    </>
  );
}

function ValueCase(props: CaseProps & { type: ParameterType | null }) {
  const { values, item, index, type, onChange } = props;
  const { t } = useTranslation();
  const written = (item.values ?? []).map(String);
  return (
    <li className={styles.case}>
      <CaseBody {...props}>
        {type === "bool" ? (
          <fieldset className={styles.choices}>
            <legend className={forms.label}>{t("flow.caseValues", { number: index + 1 })}</legend>
            {[true, false].map((value) => (
              <label key={String(value)} className={panel.check}>
                <input
                  type="checkbox"
                  checked={item.values?.includes(value) ?? false}
                  onChange={({ target: { checked } }) => void onChange((now) => ({
                    ...now, values: [true, false].filter((other) => (other === value ? checked : now.values?.includes(other))),
                  })).then((message) => message && values.onRefused(message))}
                />
                <span>{t(value ? "parameters.yes" : "parameters.no")}</span>
              </label>
            ))}
          </fieldset>
        ) : (
          <CheckedText
            label={t("flow.caseValues", { number: index + 1 })}
            value={written.join("\n")}
            hint={t("flow.caseValuesHint")}
            against={type ?? ""}
            code={false}
            onSave={async (text) => {
              const read = readValues(text, type);
              if (read.wrong !== null) return t(`flow.wrongValue_${type!}`, { value: read.wrong });
              return onChange((now) => ({ ...now, values: read.values }));
            }}
            onRefused={values.onRefused}
          />
        )}
      </CaseBody>
    </li>
  );
}

function ConditionCase({ onMove, ...props }: CaseProps & { onMove: (by: 1 | -1) => void }) {
  const { values, item, index, count, onChange } = props;
  const { t } = useTranslation();
  const sortable = useSortable({ id: item.id });
  const name = caseText(t, values.node, item.id);
  return (
    <li
      ref={sortable.setNodeRef}
      className={sortable.isDragging ? `${styles.case} ${styles.dragging}` : styles.case}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
    >
      <CaseBody
        {...props}
        tools={(
          <>
            <button
              type="button"
              className={buttons.icon}
              aria-label={t("flow.moveCase", { number: index + 1, name })}
              title={t("steps.moveHint")}
              {...sortable.attributes}
              {...sortable.listeners}
            >
              <GripVertical size={14} aria-hidden="true" />
            </button>
            <span className={styles.number} aria-hidden="true">{index + 1}</span>
            <button type="button" className={buttons.icon} aria-label={t("pipeline.moveUp", { name })} disabled={index === 0} onClick={() => onMove(-1)}>
              <ArrowUp size={14} aria-hidden="true" />
            </button>
            <button type="button" className={buttons.icon} aria-label={t("pipeline.moveDown", { name })} disabled={index === count - 1} onClick={() => onMove(1)}>
              <ArrowDown size={14} aria-hidden="true" />
            </button>
          </>
        )}
      >
        <CheckedText
          label={t("flow.caseCondition", { number: index + 1 })}
          value={item.condition ?? ""}
          onSave={(condition) => onChange((now) => ({ ...now, condition }))}
          onRefused={values.onRefused}
        />
      </CaseBody>
    </li>
  );
}

export function SwitchSettings({ values, notices }: { values: NodeValues; notices: WorkflowGraph["notices"] }) {
  const { t } = useTranslation();
  const { node, document, settings, onRefused } = values;
  const mode = switchMode(node);
  const cases = casesOf(node);
  const name = useId();
  /** The change to compare by value that would lose the conditions of some cases. */
  const [losing, setLosing] = useState<Case[] | null>(null);
  const type = bindingType(document, node.bindings?.[DATUM]);
  const uncovered = (notices ?? []).filter((notice) => notice.node_id === node.id && notice.code === "workflow_choices_without_case")
    .flatMap((notice) => (notice.details?.values ?? []) as Scalar[]);

  const keep = (made: Reconfigure) => void settings(made).then((message) => message && onRefused(message));
  const setCases = (next: (cases: Case[]) => Case[]) =>
    settings((now) => ({ config: { ...now.config, cases: next(casesOf(now)) } }));
  const change = (next: (cases: Case[]) => Case[]) => void setCases(next).then((message) => message && onRefused(message));
  const choose = (next: SwitchMode) => {
    if (next === mode) return;
    if (next === "conditions") return keep((now) => toConditions(document, now));
    const { lost } = toValues(document, node);
    if (lost.length) setLosing(lost);
    else keep((now) => toValues(document, now));
  };
  /** Put a case in the place of another. */
  const move = (id: string, over: string) => change((now) => {
    const order = [...now];
    const to = order.findIndex((item) => item.id === over);
    const from = order.findIndex((item) => item.id === id);
    if (from < 0 || to < 0) return now;
    order.splice(to, 0, order.splice(from, 1)[0]);
    return order;
  });
  const props = (item: Case, index: number): CaseProps => ({
    values, item, index, count: cases.length,
    onChange: (made) => setCases((now) => now.map((other) => (other.id === item.id ? made(other) : other))),
    onRemove: () => change((now) => now.filter((other) => other.id !== item.id)),
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const at = (id: string | number | undefined) => cases.findIndex((item) => item.id === id) + 1;
  const called = (id: string | number) => caseText(t, node, String(id));
  /** Whether the case being moved has left its place. */
  const moved = useRef(false);
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      moved.current = false;
      return t("flow.dnd.picked", { name: called(active.id), n: at(active.id) });
    },
    onDragOver: ({ active, over }) => {
      // where it was picked up, which would be said over that it was
      if (!moved.current && over?.id === active.id) return undefined;
      moved.current = true;
      return over ? t("flow.dnd.over", { name: called(active.id), n: at(over.id) }) : t("flow.dnd.outside");
    },
    onDragEnd: ({ active, over }) => (over ? t("flow.dnd.dropped", { name: called(active.id), n: at(over.id) }) : t("steps.dnd.cancelled")),
    onDragCancel: () => t("steps.dnd.cancelled"),
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) move(String(active.id), String(over.id));
  };

  return (
    <>
      <fieldset className={styles.modes}>
        <legend className={forms.label}>{t("flow.modeTitle")}</legend>
        {SWITCH_MODES.map((item) => {
          const Icon = MODE_ICONS[item];
          return (
            <label key={item} className={styles.mode} data-chosen={item === mode || undefined}>
              <input type="radio" name={name} checked={item === mode} onChange={() => choose(item)} />
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>{t(`flow.mode_${item}`)}</strong>
                <small>{t(`flow.modeHelp_${item}`)}</small>
              </span>
            </label>
          );
        })}
      </fieldset>
      {mode === "value" && (
        <NeededValues values={values} title={t("flow.datum")} hint={t("flow.datumHint")} labels={{ [DATUM]: t("flow.datum") }} />
      )}
      <div role="group" aria-label={t("flow.cases")}>
        <span className={forms.label}>{t("flow.cases")}</span>
        <p className={forms.hint}>{t(`flow.casesHint_${mode}`)}</p>
        {mode === "value" ? (
          <ul className={styles.cases}>
            {cases.map((item, index) => <ValueCase key={`${node.id} ${item.id}`} {...props(item, index)} type={type} />)}
          </ul>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
            accessibility={{ announcements, screenReaderInstructions: { draggable: t("flow.dnd.instructions") } }}
          >
            <SortableContext items={cases.map((item) => item.id)} strategy={verticalListSortingStrategy}>
              <ol className={styles.cases}>
                {cases.map((item, index) => (
                  <ConditionCase key={`${node.id} ${item.id}`} {...props(item, index)} onMove={(by) => move(item.id, cases[index + by].id)} />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
        {uncovered.length > 0 && (
          <div className={styles.uncovered}>
            <p className={panel.warning}>
              <TriangleAlert size={14} aria-hidden="true" /> {t("flow.uncovered", { count: uncovered.length, values: uncovered.join(", ") })}
            </p>
            <button
              type="button"
              className={buttons.button}
              onClick={() => change((now) => {
                // first in the cases that have nothing yet
                const left = [...uncovered];
                const filled = now.map((item) => (item.values?.length || !left.length ? item : { ...item, values: [left.shift()!] }));
                return [...filled, ...left.map((value) => ({ id: newCaseId(), values: [value] }))];
              })}
            >
              {t("flow.addUncovered", { count: uncovered.length })}
            </button>
          </div>
        )}
        <button
          type="button"
          className={buttons.button}
          onClick={() => change((now) => [...now, mode === "value" ? { id: newCaseId(), values: [] } : { id: newCaseId(), condition: "" }])}
        >
          <Plus size={14} aria-hidden="true" />
          {t("flow.addCase")}
        </button>
        <div className={styles.other}>
          <strong>{t("pipeline.port_other")}</strong>
          <p className={forms.hint}>{t("flow.otherHint")}</p>
          <Destination values={values} port={OTHER} />
        </div>
      </div>
      {mode === "conditions" && <NeededValues values={values} title={t("flow.valuesTitle")} hint={t("flow.namesHint")} />}
      {losing && (
        <Dialog
          open
          onOpenChange={(open) => !open && setLosing(null)}
          title={t("flow.losingTitle")}
          footer={(
            <>
              <button type="button" className={buttons.button} onClick={() => setLosing(null)}>{t("common.cancel")}</button>
              <button
                type="button"
                className={buttons.danger}
                onClick={() => {
                  keep((now) => toValues(document, now));
                  setLosing(null);
                }}
              >
                {t("flow.changeMode")}
              </button>
            </>
          )}
        >
          <p>{t("flow.losingBody", { count: losing.length })}</p>
          <ul className={styles.lost}>
            {losing.map((item) => <li key={item.id}><code>{item.condition}</code></li>)}
          </ul>
          <p>{t("flow.losingRest")}</p>
        </Dialog>
      )}
    </>
  );
}
