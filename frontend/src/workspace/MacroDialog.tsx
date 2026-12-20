import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import {
  outdatedSteps, useMacroDraft, useOwnOperations, useSaveMacro, type DraftSource, type SaveMacroVariables,
} from "../api/custom";
import { useActiveDataset, useDatasetPreview } from "../api/datasets";
import { useProject } from "../api/projects";
import { useOperations } from "../api/queries";
import type { MacroDraft, MacroField, MacroTarget, OwnScope } from "../api/types";
import { errorText } from "../i18n/errors";
import { stepDetail } from "../operations/detail";
import { buildKwargs, initialValue, type FieldError, type FieldValue } from "../operations/form";
import formStyles from "../operations/OperationForm.module.css";
import { ParamField } from "../operations/ParamField";
import { useStepTitle } from "../operations/titles";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import styles from "./MacroDialog.module.css";
import { useWorkspaceDialogs } from "./store";
import workspace from "./Workspace.module.css";

/** What the user changed in a field; the rest is as the draft says. */
interface FieldEdit {
  ask?: boolean;
  label?: string;
  value?: FieldValue;
}

/** A field with the user's changes, ready to be saved. */
interface Row extends MacroField {
  key: string;
  label: string;
  shown: FieldValue;
  error: FieldError | null;
}

const isColumn = (field: MacroField) => ["column", "columns"].includes(field.param.kind);
const isEmpty = (value: unknown) => value === null || value === undefined || value === "";

/** The columns the values of a draft name, besides the ones of the table. */
function usedColumns(draft: MacroDraft): string[] {
  const values = draft.fields.filter(isColumn).map((field) => field.value);
  return values.flat().filter((name): name is string => typeof name === "string");
}

/**
 * The fields of the draft with the changes of the user. ``keyOf`` names a parameter in a way that does not change when
 * other steps are chosen. A value the user did not touch goes back exactly as it came.
 */
function applyEdits(draft: MacroDraft, edits: Record<string, FieldEdit>, columns: string[], keyOf: (target: MacroTarget) => string) {
  return draft.fields.map((field): Row => {
    const keys = field.targets.map(keyOf);
    const key = keys.find((item) => item in edits) ?? keys[0];
    const edit = edits[key] ?? {};
    const ask = edit.ask ?? field.ask;
    let { value } = field;
    let error: FieldError | null = null;
    if (edit.value !== undefined) {
      const param = { ...field.param, required: true }; // the default value also counts as given
      const built = buildKwargs({ params: [param] }, { [param.name]: edit.value });
      error = built.errors[param.name] ?? null;
      value = built.kwargs?.[param.name] ?? null;
    } else if (isEmpty(value)) {
      error = { code: "required" };
    }
    if (error?.code === "required" && (ask || !field.param.required)) error = null; // can be left for later, or has a default
    return {
      ...field, key, ask, value, error,
      label: edit.label ?? field.label ?? field.name,
      shown: edit.value ?? initialValue({ ...field.param, default: field.value }, columns),
    };
  });
}

/** The part both dialogs share: name, description and what is asked each time. */
function MacroForm({ title, intro, name, description, source, steps, numberOf, scope, editing, onClose }: {
  title: string;
  intro: string;
  name: string;
  description: string;
  source: DraftSource;
  /** Where the steps are chosen. */
  steps?: (draft: MacroDraft | undefined) => ReactNode;
  /** The number the user sees for a step of the dataset; without it, its place in the macro. */
  numberOf?: (stepId: string) => number;
  scope: OwnScope;
  /** The macro being changed, and the version it was opened from. */
  editing?: { name: string; sha256: string };
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const project = useProject();
  const operations = useOperations(i18n.language).data;
  const stepTitle = useStepTitle();
  const preview = useDatasetPreview(useActiveDataset()?.id);
  const show = useWorkspaceDialogs((state) => state.show);
  const query = useMacroDraft(source);
  const save = useSaveMacro();
  const [given, setGiven] = useState({ title: name, description, scope });
  const [edits, setEdits] = useState<Record<string, FieldEdit>>({});
  const [attempts, setAttempts] = useState(0);
  const fieldsRef = useRef<HTMLDivElement>(null);

  const draft = query.data;
  const columns = useMemo(() => {
    const known = draft?.columns ?? preview.data?.columns.map((column) => column.name) ?? [];
    return draft ? [...new Set([...known, ...usedColumns(draft)])] : [];
  }, [draft, preview.data]);
  const rows = useMemo(
    () => (draft
      ? applyEdits(draft, edits, columns, (target) => `${draft.step_ids[target.step] ?? target.step}:${target.param}`) : []),
    [draft, edits, columns],
  );
  const exists = save.error instanceof ApiError && save.error.code === "file_exists";

  useEffect(() => {
    if (attempts) fieldsRef.current?.querySelector<HTMLElement>("[data-invalid] :is(input, select, textarea)")?.focus();
  }, [attempts]);

  const change = (row: Row, edit: FieldEdit) => {
    save.reset();
    setEdits((current) => ({ ...current, [row.key]: { ...current[row.key], ...edit } }));
  };
  const describe = (edit: Partial<typeof given>) => {
    save.reset();
    setGiven((current) => ({ ...current, ...edit }));
  };

  const ready = draft !== undefined && !query.isPlaceholderData && draft.steps.length > 0 && given.title.trim() !== "";
  const submit = async () => {
    if (!draft || !ready || save.isPending) return;
    if (rows.some((row) => row.error)) {
      setAttempts((count) => count + 1);
      return;
    }
    const variables: SaveMacroVariables = {
      title: given.title.trim(),
      description: given.description.trim(),
      scope: given.scope,
      steps: draft.steps,
      fields: rows.map((row) => ({
        name: row.name, label: row.label.trim() || row.name, ask: row.ask, value: row.value, targets: row.targets,
      })),
      ...(editing ? { name: editing.name, base_sha256: editing.sha256 } : {}),
      ...(exists ? { overwrite: true } : {}),
    };
    try {
      const lists = await save.mutateAsync(variables);
      if (given.scope === "project" && outdatedSteps(project.data, lists, lists.name).length) {
        show({ kind: "updateSteps", name: lists.name });
      } else onClose();
    } catch {
      // shown below
    }
  };

  const helpOf = (row: Row) => {
    const operation = operations?.find((item) => item.name === draft?.steps[row.targets[0].step].function);
    return operation?.params.find((param) => param.name === row.targets[0].param)?.help ?? row.param.help;
  };
  const numberAt = (index: number) => (numberOf && draft ? numberOf(draft.step_ids[index]) : index + 1);
  /** A column that is not there before the steps: probably one of them makes it. */
  const isMade = (row: Row) =>
    draft?.columns && [row.value].flat().some((column) => !isEmpty(column) && !draft.columns!.includes(String(column)));
  const field = (row: Row) => {
    const { param: name } = row.targets[0];
    const also = [...new Set(row.targets.slice(1).map((target) => target.step))].filter((step) => step !== row.targets[0].step);
    const hint = !row.ask ? null
      : isColumn(row) ? (isMade(row) ? "hintMade" : "hintColumn")
        : isEmpty(row.value) ? "hintEmpty" : "hintValue";
    return (
      <div key={row.key} className={styles.row} role="group" aria-label={t("own.macro.field", { name })}>
        <ParamField
          param={{ ...row.param, name, ui: {}, help: helpOf(row) }}
          value={row.shown}
          onChange={(value) => change(row, { value })}
          columns={columns}
          error={row.error && (attempts > 0 || row.error.code !== "required") ? row.error : undefined}
        />
        {also.length > 0 && (
          <p className={forms.hint}>{t("own.macro.shared", { count: also.length, steps: also.map(numberAt).join(", ") })}</p>
        )}
        <div className={styles.ask}>
          <label className={formStyles.check}>
            <input type="checkbox" checked={row.ask} onChange={(event) => change(row, { ask: event.target.checked })} />
            <span>{t("own.macro.ask")}</span>
          </label>
          {row.ask && (
            <label className={styles.label}>
              <span>{t("own.macro.label")}</span>
              <input
                className={forms.input}
                value={row.label}
                maxLength={200}
                onChange={(event) => change(row, { label: event.target.value })}
              />
            </label>
          )}
        </div>
        {hint && <p className={forms.hint}>{t(`own.macro.${hint}`)}</p>}
      </div>
    );
  };
  /** The parameters the step was given and the ones the macro asks for are shown; the rest, behind a disclosure. */
  const isMain = (row: Row) =>
    row.ask || row.key in edits || row.targets.some((target) => target.param in draft!.steps[target.step].kwargs);

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description={intro}
      width={880}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={exists ? buttons.danger : buttons.primary}
            disabled={!ready || save.isPending}
            onClick={() => void submit()}
          >
            {t(exists ? "code.replace" : editing ? "own.macro.save" : "own.macro.submit")}
          </button>
        </>
      }
    >
      <div className={styles.layout}>
        <div className={styles.about}>
          <label className={forms.field}>
            <span className={forms.label}>{t("own.macro.name")}</span>
            <input
              className={forms.input}
              value={given.title}
              maxLength={100}
              placeholder={t("own.macro.nameExample")}
              onChange={(event) => describe({ title: event.target.value })}
            />
          </label>
          <label className={forms.field}>
            <span className={forms.label}>{t("own.macro.description")}</span>
            <textarea
              className={`${forms.input} ${styles.description}`}
              rows={2}
              maxLength={2000}
              value={given.description}
              onChange={(event) => describe({ description: event.target.value })}
            />
          </label>
          {steps?.(draft)}
          {!editing && (
            <fieldset className={workspace.choice}>
              <legend className={forms.label}>{t("code.where")}</legend>
              {(["project", "library"] as const).map((item) => (
                <label key={item} className={workspace.check}>
                  <input type="radio" name="macro-scope" checked={given.scope === item} onChange={() => describe({ scope: item })} />
                  <span>{t(`own.where_${item}`)}</span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <div className={styles.fields} ref={fieldsRef}>
          <h3 className={styles.heading}>{t("own.macro.fields")}</h3>
          <p className={forms.hint}>{t("own.macro.fieldsHint")}</p>
          {draft && draft.steps.length === 0 && <p>{t("own.macro.chooseOne")}</p>}
          {draft?.steps.map((step, index) => {
            const own = rows.filter((row) => row.targets[0].step === index);
            const main = own.filter(isMain);
            const others = own.filter((row) => !isMain(row));
            const heading = t("own.macro.step", { n: numberAt(index), title: stepTitle(step) });
            return (
              <section key={draft.step_ids[index] ?? index} className={styles.step} aria-label={heading}>
                <h4>{heading}</h4>
                {main.map(field)}
                {own.length === 0 && <p className={forms.hint}>{t("own.macro.nothingToAsk")}</p>}
                {others.length > 0 && (
                  <details className={formStyles.exampleBox}>
                    <summary>{t("own.macro.others", { count: others.length })}</summary>
                    {others.map(field)}
                  </details>
                )}
              </section>
            );
          })}
          {query.isError && (
            <p role="alert" className={forms.error}>
              {errorText(t, query.error)}
            </p>
          )}
        </div>
      </div>
      {save.isError && (
        <p role="alert" className={exists ? workspace.warning : forms.error}>
          {exists
            ? t(editing ? "own.macro.changed" : `own.exists_${given.scope}`, { name: given.title.trim() })
            : errorText(t, save.error)}
        </p>
      )}
    </Dialog>
  );
}

/** Save steps of a dataset as one operation: the user chooses them, its name and what it asks for each time. */
export function CreateMacroDialog({ datasetId, onClose }: { datasetId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const dataset = useProject().data?.manifest.datasets.find((item) => item.id === datasetId);
  const stepTitle = useStepTitle();
  const [chosen, setChosen] = useState<string[] | null>(null); // null: the ones the app proposes
  if (!dataset) return null;

  const picker = (draft: MacroDraft | undefined) => {
    const selected = chosen ?? draft?.step_ids ?? [];
    const usable = dataset.steps.filter((step) => !draft?.problems[step.id]).map((step) => step.id);
    return (
      <fieldset className={workspace.choice}>
        <legend className={forms.label}>{t("own.macro.steps")}</legend>
        <div className={styles.tools}>
          <button type="button" className={formStyles.textButton} onClick={() => setChosen(usable)}>
            {t("own.macro.all")}
          </button>
          <button type="button" className={formStyles.textButton} onClick={() => setChosen([])}>
            {t("own.macro.none")}
          </button>
        </div>
        <div className={styles.steps}>
          {dataset.steps.map((step, index) => {
            const problem = draft?.problems[step.id];
            const detail = problem ? t(`own.macro.problem_${problem}`) : stepDetail(step);
            return (
              <label key={step.id} className={styles.choice} data-disabled={problem ? "" : undefined}>
                <input
                  type="checkbox"
                  disabled={!draft || Boolean(problem)}
                  checked={selected.includes(step.id)}
                  onChange={(event) =>
                    setChosen(event.target.checked ? [...selected, step.id] : selected.filter((id) => id !== step.id))
                  }
                />
                <span>
                  {index + 1}. {stepTitle(step)}
                  {detail && <span className={styles.detail}>{detail}</span>}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
    );
  };

  return (
    <MacroForm
      title={t("own.macro.createTitle")}
      intro={t("own.macro.createIntro")}
      name=""
      description=""
      source={{ dataset_id: datasetId, step_ids: chosen }}
      steps={picker}
      numberOf={(id) => dataset.steps.findIndex((step) => step.id === id) + 1}
      scope="project"
      onClose={onClose}
    />
  );
}

/** Change the name, the description, the fields and the fixed values of a macro. Its steps stay the same. */
export function EditMacroDialog({ scope, name, onClose }: { scope: OwnScope; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const own = useOwnOperations().data;
  // the version it was opened from stays while the dialog is open
  const [item] = useState(() => own?.[scope].find((entry) => entry.name === name && entry.type === "macro"));
  if (!item?.definition || !item.sha256) return null;
  return (
    <MacroForm
      title={t("own.macro.editTitle", { title: item.title })}
      intro={t(scope === "project" ? "own.macro.editIntro" : "own.macro.editIntroLibrary")}
      name={item.title}
      description={item.definition.description}
      source={{ definition: item.definition }}
      scope={scope}
      editing={{ name, sha256: item.sha256 }}
      onClose={onClose}
    />
  );
}
