/**
 * The parameters of a node, edited where it is drawn, in the panel or in a dialog. The three keep a change the same
 * way: the fields say what changes, and Core refuses what is wrong before it is saved.
 */
import { SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import type { Operation, OperationParam } from "../../api/types";
import type { NodeInputs } from "../../api/workflows";
import { asText, buildKwargs, type FieldError, type FieldValue, type MappingRow } from "../../operations/form";
import { ParamField } from "../../operations/ParamField";
import type { Rule } from "../../operations/rules/rules";
import { RulesEditor } from "../../operations/rules/RulesEditor";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { HelpLink } from "../../wiki/HelpLink";
import { BindingDialog, BoundValue, canTake, TakeValue, type NodeValues } from "./Bindings";
import {
  fieldChange, nodeValues, offeredColumns, parametersOf, quickParams, withParameters, type ConfigChange, type Parameters,
} from "./nodeForm";
import styles from "./PipelineBuilder.module.css";

export interface NodeForm {
  node: string;
  operation: Operation;
  parameters: Parameters;
  /** What reaches the node, once known. */
  inputs: NodeInputs["inputs"];
  /** Why some columns cannot be offered. */
  hint: string | null;
  /** Keep a change; resolves with why it was refused, or null. */
  configure: (change: ConfigChange) => Promise<string | null>;
  /** A change refused after its field was gone. */
  onRefused: (message: string) => void;
  /** The ones that come from somewhere else, or could. */
  values: NodeValues;
}

/** The rules of ``validate`` have an editor of their own. */
const isRules = (operation: Operation, param: OperationParam) => operation.name === "validate" && param.name === "checks";

/** The operation with only the parameters whose value is written in the fields of the node. */
const written = ({ operation, values }: NodeForm): Operation => ({
  ...operation, params: operation.params.filter((param) => !values.node.bindings?.[param.name] && !isRules(operation, param)),
});

/** Fields that keep their value as soon as it is chosen; the others when they are left. */
const AT_ONCE = new Set(["bool", "choice", "column", "columns"]);

/** One field of the node: what is typed stays on screen until it is kept, or while it is refused. */
function Field({ form, param, compact }: { form: NodeForm; param: OperationParam; compact?: boolean }) {
  const { t } = useTranslation();
  const value = nodeValues(form.operation, form.parameters)[param.name];
  const kept = JSON.stringify(value);
  const [draft, setDraft] = useState<FieldValue>(value);
  const [error, setError] = useState<FieldError>();
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    setDraft(JSON.parse(kept) as FieldValue);
    setError(undefined);
    setRefused(null);
  }, [kept]);

  const mounted = useRef(true);
  const sent = useRef<string | null>(null);
  const commit = (next: FieldValue) => {
    const text = JSON.stringify(next);
    if (text === kept || text === sent.current) return;
    const { change, errors } = fieldChange(form.operation, { [param.name]: next }, [param.name]);
    setError(errors[param.name]);
    setRefused(null);
    if (!change) {
      if (!mounted.current) {
        const problem = errors[param.name];
        form.onRefused(`${param.name}: ${t(`operations.errors.${problem.code}`, "limit" in problem ? { limit: problem.limit } : {})}`);
      }
      return;
    }
    sent.current = text;
    void form.configure(change).then((message) => {
      sent.current = null;
      if (!message) return;
      if (mounted.current) setRefused(message);
      else form.onRefused(message);
    });
  };

  // the field can go without losing the focus first: another thing gets selected
  const leave = useRef(() => {});
  leave.current = () => commit(draft);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      leave.current();
    };
  }, []);

  const change = (next: FieldValue) => {
    setDraft(next);
    if (AT_ONCE.has(param.kind)) commit(next);
  };
  const onBlur = (event: FocusEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget)) commit(draft);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const held = event.ctrlKey || event.metaKey;
    const enter = event.key === "Enter" && ((event.target as HTMLElement).tagName === "INPUT" || held);
    if (enter || (held && event.key.toLowerCase() === "s")) commit(draft);
  };

  return (
    <div onBlur={onBlur} onKeyDown={onKeyDown}>
      <ParamField
        param={param}
        value={draft}
        onChange={change}
        columns={offeredColumns(param, form.inputs, form.parameters)}
        error={error}
        example={form.operation.example?.[param.name]}
        compact={compact}
      />
      {refused && <p role="alert" className={styles.refused}>{refused}</p>}
    </div>
  );
}

/** The few fields of the selected node, inside it. */
export function QuickParameters({ form }: { form: NodeForm }) {
  return <>{quickParams(written(form)).map((param) => <Field key={`${form.node} ${param.name}`} form={form} param={param} compact />)}</>;
}

/** What a mapping or a list holds, in one line. */
function summary(value: FieldValue): string {
  if (!Array.isArray(value)) return asText(value);
  return value.map((item) => (Array.isArray(item) ? `${item[0]} → ${(item as MappingRow)[1]}` : item)).join(", ");
}

/** Every parameter of the node in the panel; mappings and lists are edited in the dialog. */
export function PanelParameters({ form, title, topic }: { form: NodeForm; title: string; topic: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  /** The parameter whose value is being taken from somewhere else. */
  const [taking, setTaking] = useState<string | null>(null);
  const values = nodeValues(form.operation, form.parameters);
  if (!form.operation.params.length) return null;
  return (
    <div className={styles.fields}>
      {form.hint && <p className={forms.hint}>{form.hint}</p>}
      {form.operation.params.map((param) => {
        const key = `${form.node} ${param.name}`;
        const source = form.values.node.bindings?.[param.name];
        if (isRules(form.operation, param)) return <NodeRules key={key} form={form} />;
        if (source) {
          return <BoundValue key={key} values={form.values} target={param.name} source={source} onChange={() => setTaking(param.name)} />;
        }
        if (param.kind === "mapping" || param.kind === "list") {
          return (
            <div key={key} className={`${forms.field} ${styles.linkable}`}>
              <span className={forms.label}>{param.name}</span>
              <span className={styles.summary}>{summary(values[param.name]) || t("pipeline.notSet")}</span>
              <button type="button" className={buttons.button} onClick={() => setOpen(true)}>
                {t("pipeline.editParameter", { name: param.name })}
              </button>
              {canTake(form.values, param.name) && <TakeValue name={param.name} onClick={() => setTaking(param.name)} />}
            </div>
          );
        }
        return (
          <div key={key} className={styles.linkable}>
            <Field form={form} param={param} />
            {canTake(form.values, param.name) && <TakeValue name={param.name} onClick={() => setTaking(param.name)} />}
          </div>
        );
      })}
      <button type="button" className={buttons.button} onClick={() => setOpen(true)}>
        <SlidersHorizontal size={14} aria-hidden="true" />
        {t("pipeline.configure")}
      </button>
      {taking && <BindingDialog values={form.values} target={taking} onClose={() => setTaking(null)} />}
      {open && <ParametersDialog form={form} title={title} topic={topic} onClose={() => setOpen(false)} />}
    </div>
  );
}

const rulesIn = (parameters: Parameters): Rule[] => (Array.isArray(parameters.checks) ? parameters.checks as Rule[] : []);

/** The rules of a ``validate``. */
function NodeRules({ form }: { form: NodeForm }) {
  return (
    <RulesEditor
      rules={rulesIn(form.parameters)}
      use="validate"
      columns={form.inputs.find((input) => input.port === "input")?.columns ?? []}
      onSave={(change) => form.values.settings((now) => {
        const parameters = parametersOf(now);
        return { config: withParameters(now, { ...parameters, checks: change(rulesIn(parameters)) }) };
      })}
    />
  );
}

/** The whole form of the operation: it asks for what is required and keeps nothing until it is saved. */
function ParametersDialog({ form: whole, title, topic, onClose }: {
  form: NodeForm; title: string; topic: string; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [form] = useState(() => ({ ...whole, operation: written(whole) }));
  const [initial] = useState(() => nodeValues(form.operation, form.parameters));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, FieldError>>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const body = useRef<HTMLFormElement>(null);

  const save = async () => {
    const all = buildKwargs(form.operation, values);
    setErrors(all.errors);
    setRefused(null);
    const touched = form.operation.params
      .map((param) => param.name)
      .filter((name) => JSON.stringify(values[name]) !== JSON.stringify(initial[name]));
    const { change } = fieldChange(form.operation, values, touched);
    if (!all.kwargs || !change) return;
    setSaving(true);
    const message = await form.configure(change);
    setSaving(false);
    if (message) setRefused(message);
    else onClose();
  };
  useEffect(() => {
    body.current?.querySelector<HTMLElement>("[data-invalid] :is(input, select, textarea)")?.focus();
  }, [errors]);

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("pipeline.configureTitle", { name: title })}
      help={<HelpLink topic={topic} about={title} apart />}
      description={form.operation.description}
      width={640}
      footer={(
        <>
          <button type="button" className={buttons.button} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className={buttons.primary} disabled={saving} onClick={() => void save()}>
            {t("common.save")}
          </button>
        </>
      )}
    >
      <form
        ref={body}
        className={styles.fields}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {form.hint && <p className={forms.hint}>{form.hint}</p>}
        {form.operation.params.map((param) => (
          <ParamField
            key={param.name}
            param={param}
            value={values[param.name]}
            onChange={(value) => setValues((current) => ({ ...current, [param.name]: value }))}
            columns={offeredColumns(param, form.inputs, form.parameters)}
            error={errors[param.name]}
            example={form.operation.example?.[param.name]}
          />
        ))}
        {refused && <p role="alert" className={styles.refused}>{refused}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
