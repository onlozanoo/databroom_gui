/** The parameters of a workflow, a project or this computer: what each one is worth, and adding, changing and removing them. */
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Parameter } from "../api/parameters";
import buttons from "../ui/buttons.module.css";
import { draftOf, ParameterFields, readParameter, type ParameterDraft } from "./ParameterFields";
import styles from "./Parameters.module.css";
import { valueText, withParameter } from "./values";

export interface ParameterListProps {
  /** Whose they are, for the names of the buttons. */
  of: "workflow" | "project" | "global";
  items: Parameter[];
  /** Keep them all; resolves with why they were refused, or null. */
  onSave: (items: Parameter[]) => Promise<string | null>;
  /** What to say of one, instead of its value. */
  about?: (parameter: Parameter) => ReactNode;
  /** Those from outside that a workflow can use. */
  offered?: { parameter: Parameter; from: string }[];
}

export function ParameterList({ of, items, onSave, about, offered = [] }: ParameterListProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<ParameterDraft | null>(null);
  /** The name of the one being changed; null: it is new. */
  const [editing, setEditing] = useState<string | null>(null);
  const [errors, setErrors] = useState<ReturnType<typeof readParameter>["errors"]>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const opened = draft !== null;
  useEffect(() => {
    if (opened) form.current?.querySelector<HTMLElement>("input:not([readonly]), select")?.focus();
  }, [opened, editing]);

  const open = (parameter?: Parameter) => {
    setDraft(draftOf(parameter));
    setEditing(parameter?.id ?? null);
    setErrors({});
    setRefused(null);
  };
  const close = () => {
    setDraft(null);
    add.current?.focus();
  };
  const keep = async (next: Parameter[]) => {
    setSaving(true);
    const message = await onSave(next);
    setSaving(false);
    setRefused(message);
    return message === null;
  };
  const save = async () => {
    const read = readParameter(draft!);
    setErrors(read.errors);
    if (!read.parameter) return;
    if (editing === null && items.some((item) => item.id === read.parameter!.id)) {
      return setRefused(t("parameters.repeated", { name: read.parameter.id }));
    }
    if (await keep(withParameter(items, read.parameter))) close();
  };
  return (
    <div>
      {items.length > 0 && (
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <div>
                <span className={styles.name}>{item.id}</span> · {t(`parameters.type_${item.type}`)}
                {about ? about(item) : <p className={styles.about}>{valueText(t, item.default)}</p>}
                {item.description && <p className={styles.about}>{item.description}</p>}
              </div>
              <span className={styles.actions}>
                <button
                  type="button"
                  className={buttons.icon}
                  aria-label={t("parameters.edit", { name: item.id })}
                  title={t("parameters.edit", { name: item.id })}
                  onClick={() => open(item)}
                >
                  <Pencil size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={buttons.icon}
                  aria-label={t("parameters.remove", { name: item.id })}
                  title={t("parameters.remove", { name: item.id })}
                  disabled={saving}
                  onClick={() => void keep(items.filter((other) => other !== item)).then((done) => done && (!draft || editing === item.id) && close())}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {draft && (
        <form
          ref={form}
          className={styles.form}
          aria-label={editing === null ? t(`parameters.add_${of}`) : t("parameters.edit", { name: editing })}
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void save();
          }}
        >
          <ParameterFields draft={draft} onChange={setDraft} errors={errors} rules={of === "workflow"} fixed={editing !== null} />
          <div className={styles.actions}>
            <button type="submit" className={buttons.primary} disabled={saving}>{t("parameters.keep")}</button>
            <button type="button" className={buttons.button} onClick={close}>{t("common.cancel")}</button>
          </div>
        </form>
      )}
      {refused && <p role="alert" className={styles.refused}>{refused}</p>}
      <div className={styles.actions}>
        <button ref={add} type="button" className={buttons.button} hidden={opened} onClick={() => open()}>
          <Plus size={14} aria-hidden="true" />
          {t(`parameters.add_${of}`)}
        </button>
        {!opened && offered.map(({ parameter, from }) => (
          <button
            key={parameter.id}
            type="button"
            className={buttons.button}
            disabled={saving}
            onClick={() => void keep([...items, {
              id: parameter.id, type: parameter.type, ...(parameter.description ? { description: parameter.description } : {}),
            }])}
          >
            <Plus size={14} aria-hidden="true" />
            {t("parameters.use", { name: parameter.id, from })}
          </button>
        ))}
      </div>
    </div>
  );
}
