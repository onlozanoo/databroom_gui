/** The values of a node that come from somewhere else: a parameter, a step that takes one out of a table, or an expression. */
import type { TFunction } from "i18next";
import { Unlink, Variable } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { type Binding, type Parameter, type ParameterType, type ParameterValue } from "../../api/parameters";
import type { Measure, NodeBindings, NodeInputs, WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { draftOf, ParameterFields, readParameter } from "../../parameters/ParameterFields";
import { fits, toDraft, typeOf, valueText, withParameter } from "../../parameters/values";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { Constant } from "./Constant";
import { LOOKING, type Reconfigure } from "./decisions";
import { applyGraphEdit, bindingsOf, VALUE, type GraphEdit } from "./graphAdapter";
import { parametersOf } from "./nodeForm";
import type { NodeText } from "./nodeText";
import styles from "./PipelineBuilder.module.css";
import { MeasureFields, type Measured } from "./ValueSettings";

/** What the values of the selected node can be, and how they are changed. */
export interface NodeValues {
  node: WorkflowNode;
  document: WorkflowDocument;
  takes: NodeBindings;
  /** What each parameter of the workflow is worth. */
  worth: ParameterValue[];
  /** The columns that reach the node, when they are known. */
  columns: string[] | null;
  describe: (node: WorkflowNode) => NodeText;
  /** Keep a change unless it brings a new problem to the node; resolves with that problem, or null. */
  attempt: (change: (document: WorkflowDocument) => WorkflowDocument, node: string) => Promise<string | null>;
  onEdit: (edit: GraphEdit) => void;
  /** What the node can take out of the table that reaches it; null: nothing. */
  measures: Measure[] | null;
  /** The columns that reach it, with their types, as far as they are known. */
  reaching: NodeInputs["inputs"];
  /** Keep another configuration of a node that decides, checks or joins branches; resolves with why not, or null.
   *  ``first``: what goes with it. */
  settings: (change: Reconfigure, first?: (document: WorkflowDocument) => WorkflowDocument) => Promise<string | null>;
  /** A change refused after its field was gone. */
  onRefused: (message: string) => void;
}

/** A place for a value, and what is being done with it. */
interface Asked {
  /** Null: one of the names is to be chosen. */
  target: string | null;
}

const NOTHING: NodeBindings = { params: [], names: [] };
export const takesOf = (graph: { bindings?: Record<string, NodeBindings> }, node: string) => graph.bindings?.[node] ?? NOTHING;

/** Where a value comes from, in words, with what it is worth when that is known. */
export function sourceText(
  t: TFunction, { document, worth, describe }: Pick<NodeValues, "document" | "worth" | "describe">, source: Binding,
): { text: string; warns: boolean } {
  if ("parameter" in source) {
    const found = worth.find((item) => item.id === source.parameter);
    if (!found) return { text: t("pipeline.fromUnknown", { name: source.parameter }), warns: true };
    if (found.code) return { text: t("pipeline.fromParameterWithout", { name: found.id }), warns: true };
    return { text: t("pipeline.fromParameter", { name: found.id, value: valueText(t, found.value) }), warns: false };
  }
  if ("node" in source) {
    const giver = document.definition.nodes.find((item) => item.id === source.node);
    return giver ? { text: t("pipeline.fromStep", { name: describe(giver).title }), warns: false }
      : { text: t("pipeline.fromStepGone"), warns: true };
  }
  if ("expression" in source) return { text: `= ${source.expression}`, warns: false };
  if ("measure" in source) {
    const measure = t(`pipeline.measure_${source.measure}`, { defaultValue: source.measure });
    return { text: source.column ? t("pipeline.measureOf", { measure, column: source.column }) : measure, warns: false };
  }
  return { text: valueText(t, source.value), warns: false };
}

/** One value that comes from somewhere else, with how to change it. */
export function BoundValue({ values, target, source, onChange, label = target, needed }: {
  values: NodeValues; target: string; source: Binding; onChange: () => void;
  /** What it is called on screen. */
  label?: string;
  /** The node cannot do without it: it changes, but is not taken away. */
  needed?: boolean;
}) {
  const { t } = useTranslation();
  const { text, warns } = sourceText(t, values, source);
  const isParam = values.takes.params.some((param) => param.name === target);
  const worth = "parameter" in source ? values.worth.find((item) => item.id === source.parameter && !item.code)?.value : undefined;
  return (
    <div className={styles.bound} role="group" aria-label={t("pipeline.valueOf", { name: label })}>
      <span>
        <span className={styles.boundName}>{label}</span>
        <span className={warns ? styles.warning : forms.hint}>← {text}</span>
      </span>
      <button
        type="button"
        className={buttons.icon}
        aria-label={t("pipeline.changeValueOf", { name: label })}
        title={t("pipeline.changeValueOf", { name: label })}
        onClick={onChange}
      >
        <Variable size={14} aria-hidden="true" />
      </button>
      {!needed && <button
        type="button"
        className={buttons.icon}
        aria-label={t(isParam ? "pipeline.writeValueOf" : "pipeline.releaseName", { name: target })}
        title={t(isParam ? "pipeline.writeValueOf" : "pipeline.releaseName", { name: target })}
        onClick={() => values.onEdit({
          type: "unbind", node: values.node.id, target, value: isParam ? worth ?? undefined : undefined,
        })}
      >
        <Unlink size={14} aria-hidden="true" />
      </button>}
    </div>
  );
}

/** The button of a field that can take its value from somewhere else. */
export function TakeValue({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useTranslation();
  const label = t("pipeline.takeValueOf", { name });
  return (
    <button type="button" className={`${buttons.icon} ${styles.take}`} aria-label={label} title={label} onClick={onClick}>
      <Variable size={14} aria-hidden="true" />
    </button>
  );
}

/** The names of the expressions of a node that are given a value, and the ones that could be. */
export function NameValues({ values, except = [] }: {
  values: NodeValues;
  /** Names that are shown somewhere else. */
  except?: string[];
}) {
  const { t } = useTranslation();
  const [asked, setAsked] = useState<Asked | null>(null);
  const { node, takes, worth, columns, onEdit } = values;
  const bound = bindingsOf(node).filter(([target]) =>
    !takes.params.some((param) => param.name === target) && !except.includes(target));
  const free = takes.names.filter((name) => !bound.some(([target]) => target === name) && !except.includes(name));
  // one called as a parameter, and not as a column, is most likely it
  const likely = free.filter((name) => worth.some((item) => item.id === name) && !columns?.includes(name));
  const byLikely = [...free.filter((name) => !columns?.includes(name)), ...free.filter((name) => columns?.includes(name))];
  if (!bound.length && !free.length) return null;
  return (
    <div className={`${styles.explained} ${styles.names}`} role="group" aria-label={t("pipeline.namesTitle")}>
      <span className={forms.label}>{t("pipeline.namesTitle")}</span>
      {bound.map(([target, source]) => (
        <BoundValue key={target} values={values} target={target} source={source} onChange={() => setAsked({ target })} />
      ))}
      {likely.map((name) => (
        <p key={name} className={styles.suggestion}>
          <span>{t("pipeline.isParameter", { name })}</span>
          <button
            type="button"
            className={buttons.button}
            aria-label={t("pipeline.useParameterNamed", { name })}
            onClick={() => onEdit({ type: "bind", node: node.id, target: name, source: { parameter: name } })}
          >
            {t("pipeline.useParameter")}
          </button>
        </p>
      ))}
      {free.length > 0 && (
        <>
          <p className={forms.hint}>{t("pipeline.namesHint")}</p>
          <button type="button" className={buttons.button} onClick={() => setAsked({ target: null })}>
            <Variable size={14} aria-hidden="true" />
            {t("pipeline.giveName")}
          </button>
        </>
      )}
      {asked && <BindingDialog values={values} target={asked.target} names={byLikely} onClose={() => setAsked(null)} />}
    </div>
  );
}

const SOURCES = ["measure", "parameter", "new", "node", "expression", "value"] as const;
type Source = (typeof SOURCES)[number];
const sourceOf = (binding: Binding | undefined): Source | null => (!binding ? null
  : "measure" in binding ? "measure"
  : "parameter" in binding ? "parameter" : "node" in binding ? "node" : "expression" in binding ? "expression" : "value");

const TYPES: ParameterType[] = ["float", "integer", "string", "bool", "date"];

/** Choose where a value comes from. ``target``: which one; without it, one of ``names``. */
export function BindingDialog({ values, target: given, names = [], label, onClose }: {
  values: NodeValues; target: string | null; names?: string[]; onClose: () => void;
  /** What ``target`` is called on screen. */
  label?: string;
}) {
  const { t } = useTranslation();
  const { node, document, takes, worth, describe, attempt } = values;
  const id = useId();
  const [target, setTarget] = useState(given ?? names[0] ?? "");
  const current = node.bindings?.[target];
  const types = takes.params.find((param) => param.name === target)?.types ?? TYPES;
  const declared = document.definition.parameters ?? [];
  const parameters = declared.filter((item) => fits(item.type, types));
  const givers = document.definition.nodes.filter((item) => item.kind === VALUE && item.id !== node.id
    && (typeof item.config.type !== "string" || fits(item.config.type as ParameterType, types)));
  // those of a type that is taken there
  const measures = (values.measures ?? []).map((item) => ({ ...item, types: item.types.filter((type) => fits(type, types)) }))
    .filter((item) => item.types.length);
  const sources = SOURCES.filter((item) => item !== "measure" || measures.length);
  const [source, setSource] = useState<Source>(sourceOf(current) ?? (parameters.some((item) => item.id === target) ? "parameter"
    : measures.length ? "measure" : parameters.length ? "parameter" : "new"));
  const [measured, setMeasured] = useState<Measured>(current && "measure" in current ? current : {});
  const [parameter, setParameter] = useState(current && "parameter" in current ? current.parameter
    : parameters.find((item) => item.id === target)?.id ?? parameters[0]?.id ?? "");
  const [giver, setGiver] = useState(current && "node" in current ? current.node : givers[0]?.id ?? "");
  const [expression, setExpression] = useState(current && "expression" in current ? current.expression : "");
  const written = parametersOf(node)[target];
  // a new one starts from what is written now
  const first = (): Partial<Parameter> => {
    const type = written === undefined ? types[0] : typeOf(written);
    return { type: fits(type, types) ? type : types[0] };
  };
  const [made, setMade] = useState(() => ({
    ...draftOf(first()), id: declared.some((item) => item.id === target) ? "" : target,
    value: toDraft(typeof written === "object" ? undefined : written as string | number | boolean | undefined),
  }));
  const [constant, setConstant] = useState(() => {
    const value = current && "value" in current ? current : undefined;
    return { ...draftOf({ type: value?.type ?? (value ? typeOf(value.value) : first().type) }), id: "x", value: toDraft(value?.value ?? undefined) };
  });
  const [errors, setErrors] = useState<ReturnType<typeof readParameter>["errors"]>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const choose = (name: string) => {
    setTarget(name);
    if (parameters.some((item) => item.id === name)) setParameter(name);
    // a new one is called as what it is for, unless it was given another name
    const suggested = (of: string) => (declared.some((item) => item.id === of) ? "" : of);
    setMade((draft) => (draft.id === suggested(target) ? { ...draft, id: suggested(name) } : draft));
  };
  const save = async () => {
    setRefused(null);
    setErrors({});
    let binding: Binding;
    let added: Parameter | null = null;
    if (source === "measure") {
      const { measure, column, type } = measured;
      if (!measure || !type || (!column && measures.find((item) => item.name === measure)?.column)) {
        return setRefused(t("flow.chooseMeasure"));
      }
      binding = { measure, ...(column ? { column } : {}), type };
    } else if (source === "new" || source === "value") {
      const read = readParameter(source === "new" ? made : constant);
      if (!read.parameter) return setErrors(read.errors);
      if (source === "new") {
        if (declared.some((item) => item.id === read.parameter!.id)) {
          return setRefused(t("parameters.repeated", { name: read.parameter.id }));
        }
        added = read.parameter;
        binding = { parameter: added.id };
      } else {
        const { type, default: value = null } = read.parameter;
        binding = { value, ...(type === "date" ? { type } : {}) };
      }
    } else if (source === "parameter") {
      if (!parameter) return setRefused(t("pipeline.noParameters"));
      binding = { parameter };
    } else if (source === "node") {
      if (!giver) return setRefused(t("pipeline.noValueSteps"));
      binding = { node: giver };
    } else {
      if (!expression.trim()) return setErrors({ value: { code: "required" } });
      binding = { expression: expression.trim() };
    }
    setSaving(true);
    const withAdded = (doc: WorkflowDocument) => (added ? applyGraphEdit(doc, {
      type: "parameters", parameters: withParameter(doc.definition.parameters ?? [], added),
    }) : doc);
    const message = LOOKING.has(node.kind)
      ? await values.settings((now) => ({ config: now.config, bindings: { ...now.bindings, [target]: binding } }), withAdded)
      : await attempt((doc) => applyGraphEdit(withAdded(doc), { type: "bind", node: node.id, target, source: binding }), node.id);
    setSaving(false);
    if (message) setRefused(message);
    else onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={given === null ? t("pipeline.giveNameTitle") : t("pipeline.valueOf", { name: label ?? target })}
      footer={(
        <>
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={buttons.primary} disabled={saving} onClick={() => void save()}>{t("common.save")}</button>
        </>
      )}
    >
      <form
        className={styles.fields}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void save();
        }}
      >
        {given === null && (
          <label className={forms.field}>
            <span className={forms.label}>{t("pipeline.nameInExpression")}</span>
            <select className={forms.input} value={target} onChange={(event) => choose(event.target.value)}>
              {names.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        )}
        <label className={forms.field}>
          <span className={forms.label}>{t("pipeline.valueFrom")}</span>
          <select
            className={forms.input}
            value={source}
            onChange={(event) => {
              setSource(event.target.value as Source);
              setErrors({});
              setRefused(null);
            }}
          >
            {sources.map((item) => <option key={item} value={item}>{t(`pipeline.valueFrom_${item}`)}</option>)}
          </select>
        </label>
        {source === "measure" && (
          <>
            <MeasureFields value={measured} measures={measures} inputs={values.reaching} onChange={setMeasured} />
            {values.node.kind !== "assert" && <p className={forms.hint}>{t("flow.measureHint")}</p>}
          </>
        )}
        {source === "parameter" && (parameters.length ? (
          <label className={forms.field}>
            <span className={forms.label}>{t("pipeline.parameter")}</span>
            <select className={forms.input} value={parameter} onChange={(event) => setParameter(event.target.value)}>
              {!parameters.some((item) => item.id === parameter) && <option value={parameter}>{parameter}</option>}
              {parameters.map((item) => {
                const found = worth.find((other) => other.id === item.id);
                return (
                  <option key={item.id} value={item.id}>
                    {found && !found.code ? `${item.id} = ${valueText(t, found.value)}` : item.id}
                  </option>
                );
              })}
            </select>
          </label>
        ) : <p className={forms.hint}>{t("pipeline.noParameters")}</p>)}
        {source === "new" && <ParameterFields draft={made} onChange={setMade} errors={errors} rules types={types} />}
        {source === "node" && (givers.length ? (
          <label className={forms.field}>
            <span className={forms.label}>{t("pipeline.valueStep")}</span>
            <select className={forms.input} value={giver} onChange={(event) => setGiver(event.target.value)}>
              {!givers.some((item) => item.id === giver) && <option value={giver}>{t("pipeline.fromStepGone")}</option>}
              {givers.map((item) => <option key={item.id} value={item.id}>{describe(item).title}</option>)}
            </select>
          </label>
        ) : <p className={forms.hint}>{t("pipeline.noValueSteps")}</p>)}
        {source === "expression" && (
          <div className={forms.field}>
            <label className={forms.label} htmlFor={id}>{t("pipeline.valueExpression")}</label>
            <input
              id={id}
              className={forms.input}
              value={expression}
              aria-describedby={`${id}-hint`}
              aria-invalid={errors.value ? true : undefined}
              onChange={(event) => setExpression(event.target.value)}
            />
            <p id={`${id}-hint`} className={forms.hint}>{t("pipeline.valueExpressionHint")}</p>
            {errors.value && <p role="alert" className={forms.error}>{t(`operations.errors.${errors.value.code}`)}</p>}
          </div>
        )}
        {source === "value" && <Constant draft={constant} types={types} onChange={setConstant} error={errors.value} />}
        {refused && <p role="alert" className={styles.refused}>{refused}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
