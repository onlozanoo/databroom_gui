/**
 * The code of a workflow, or of a part of it: the language, what is to be known of it, its lines and what can be done
 * with it. The Pipeline Builder shows it beside the results, and the Code module lets it be edited.
 */
import { AlertTriangle, Copy, Info, ListOrdered, LoaderCircle, NotebookPen, RotateCcw, Save, type LucideIcon } from "lucide-react";
import type { TFunction } from "i18next";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useCodeLanguages } from "../api/code";
import { untrustedIn, useReview } from "../api/review";
import type { CodePart, CodeSource, CodeSpan, OrderPreference, WorkflowCode, WorkflowCodeQuery } from "../api/workflowCode";
import buttons from "../ui/buttons.module.css";
import { CodeEditor } from "../ui/CodeEditor";
import { formatSize } from "../ui/format";
import codeStyles from "./Code.module.css";
import { errorWithTitles, withTitles, type Titles } from "./nodeTitle";
import { OrderDialog } from "./OrderDialog";
import { LanguageSelect, useCopy } from "./parts";
import { SaveScriptDialog, WorkflowNotebookDialog } from "./SaveScriptDialog";
import { useCodeWorkspace } from "./store";
import type { EditedCode } from "./useCode";
import styles from "./WorkflowCode.module.css";

/** A step of a workflow, or of the inside of a loop of it. */
export interface CodeStep {
  node: string;
  inside: string | null;
}

const spansOf = (code: WorkflowCode, step: CodeStep): CodeSpan[] =>
  code.spans.filter((span) => span.node === step.node && span.inside === step.inside);

/** Only the lines that a step wrote. */
function linesOf(code: WorkflowCode, step: CodeStep): string {
  const lines = code.code.split("\n");
  return spansOf(code, step).map((span) => lines.slice(span.first - 1, span.last).join("\n")).join("\n\n");
}

/** What a script does in another way than the workflow, in the language of the interface. */
function noteText(t: TFunction, note: WorkflowCode["notes"][number], titles: Titles): string {
  const { node, ...values } = note.values;
  return t(`flowCode.note_${note.code}`, { ...values, name: node === undefined ? "" : titles(node), defaultValue: note.text });
}

/** Why a step cannot be written: in the language of the interface when it is something that the script never has. */
function reasonText(t: TFunction, { code, reason }: WorkflowCode["problems"][number], source: CodeSource, titles: Titles): string {
  const said = withTitles(reason, source.document, titles);
  return code ? t(`flowCode.reason_${code}`, { defaultValue: said }) : said;
}

/** What is to be known of the code shown; with ``only``, of that step. */
function Notices({ code, source, titles, only, edited }: {
  code: WorkflowCode; source: CodeSource; titles: Titles; only: CodeStep | null; edited?: EditedCode;
}) {
  const { t } = useTranslation();
  const isShown = (node: string, inside?: string | null) =>
    !only || (node === only.node && (inside === undefined || inside === only.inside));
  const items: { key: string; warn: boolean; text: string }[] = [
    ...code.problems.filter((problem) => isShown(problem.node, problem.inside)).map((problem) => ({
      key: `problem ${problem.inside} ${problem.node}`, warn: true,
      text: t(only ? "flowCode.problemOnly" : "flowCode.problem", {
        name: titles(problem.node, problem.inside), language: code.label, reason: reasonText(t, problem, source, titles),
      }),
    })),
    ...code.notes.filter((note) => !only || note.values.node === only.node
      || (only.inside === null && note.values.source !== undefined && note.values.source === code.names[only.node]))
      .map((note, index) => ({ key: `note ${index}`, warn: true, text: noteText(t, note, titles) })),
    ...(code.order.changed && !only ? [{ key: "order", warn: false, text: t("flowCode.orderChanged") }] : []),
    ...(edited?.outdated ? [{ key: "outdated", warn: true, text: t("code.outdated") }]
      : edited?.draft ? [{ key: "edited", warn: false, text: t("code.edited") }] : []),
  ];
  if (!items.length) return null;
  return (
    // it scrolls when they do not fit, also with the keyboard
    <ul className={`${codeStyles.notices} ${styles.notices}`} aria-label={t("code.notices")} tabIndex={0}>
      {items.map((item) => (
        <li key={item.key} className={item.warn ? codeStyles.warn : codeStyles.notice}>
          {item.warn ? <AlertTriangle size={14} aria-hidden="true" /> : <Info size={14} aria-hidden="true" />}
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Why there is no code to see yet. */
function Waits({ query, source, titles }: { query: WorkflowCodeQuery; source: CodeSource; titles: Titles }) {
  const { t, i18n } = useTranslation();
  const ask = useReview((state) => state.ask);
  if (query.limit) {
    const size = (bytes: number | undefined) => formatSize(bytes ?? 0, i18n.language);
    return (
      <div className={codeStyles.state}>
        <p>{t("flowCode.limited", { size: size(query.limit.bytes), limit: size(query.limit.limit) })}</p>
        <button type="button" className={buttons.button} onClick={query.generate}>{t("flowCode.generate")}</button>
      </div>
    );
  }
  if (query.error) {
    const functions = untrustedIn(query.error);
    return (
      <div className={codeStyles.state}>
        <p role="alert">{t("code.error")}: {errorWithTitles(t, query.error, source.document, titles)}</p>
        <button
          type="button"
          className={buttons.button}
          onClick={() => (functions ? void ask(functions).then((allowed) => allowed && query.generate()) : query.generate())}
        >
          {t(functions ? "own.review" : "pipeline.retry")}
        </button>
      </div>
    );
  }
  return (
    <p role="status" className={codeStyles.state}>
      <LoaderCircle size={14} className={codeStyles.spin} aria-hidden="true" /> {t("code.loading")}
    </p>
  );
}

interface WorkflowCodeViewProps {
  source: CodeSource;
  query: WorkflowCodeQuery;
  part: CodePart;
  /** What the part is called: the name of its file, unless another is given. */
  name: string;
  titles: Titles;
  /** The step whose lines are marked. */
  step: CodeStep | null;
  /** Show only the lines of ``step``. */
  only?: boolean;
  /** The code can be edited here. */
  edited?: EditedCode;
  onOrder: (preference: OrderPreference) => unknown;
  /** What part is shown, before the language. */
  picker?: ReactNode;
  /** There is little height: what can be done with the code is a row of icons. */
  compact?: boolean;
  /** One more thing that can be done with the code. */
  action: CodeAction;
}

export interface CodeAction {
  icon: LucideIcon;
  label: string;
  /** More about it, or why it cannot be done. */
  hint?: string;
  disabled?: boolean;
  onClick: () => void;
}

const fileName = (name: string) => name.replace(/[<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

export function WorkflowCodeView({
  source, query, part, name, titles, step, only = false, edited, onOrder, picker, compact = false, action,
}: WorkflowCodeViewProps) {
  const { t } = useTranslation();
  const languages = useCodeLanguages().data ?? [];
  const chosen = useCodeWorkspace((state) => state.language);
  const [dialog, setDialog] = useState<"order" | "script" | "notebook" | null>(null);
  const { copied, copy } = useCopy();
  const code = query.data;
  const language = languages.find((item) => item.id === chosen);
  const own = code && only && step ? linesOf(code, step) : null;
  const text = own ?? edited?.text ?? code?.code ?? "";
  const span = code && step && !only && !edited?.draft ? spansOf(code, step)[0] : undefined;
  const ready = Boolean(code && text && language);
  const whole = only ? t("flowCode.onlyWhole") : undefined;
  const noNotebook = language && !language.notebook ? t("code.notebookUnavailable", { language: language.label }) : whole;
  const where = !code || !step || edited?.draft || only ? null
    : span ? t(span.first === span.last ? "flowCode.stepLine" : "flowCode.stepLines", {
      name: titles(step.node, step.inside), first: span.first, last: span.last,
    }) : t("flowCode.stepNoLines", { name: titles(step.node, step.inside) });
  const actions: CodeAction[] = [
    { icon: Copy, label: t("code.copy"), disabled: !ready, onClick: () => void copy(text) },
    {
      icon: NotebookPen, label: t("code.exportNotebook"), hint: noNotebook, disabled: !ready || Boolean(noNotebook),
      onClick: () => setDialog("notebook"),
    },
    { icon: Save, label: t("code.saveScript"), hint: whole, disabled: !ready || only, onClick: () => setDialog("script") },
    action,
  ];
  const lines = where && (
    <p className={styles.lines} data-testid="step-lines">
      {span && <span className={styles.linesBar} aria-hidden="true" />}
      {where}
    </p>
  );
  return (
    <div className={styles.view}>
      <div className={styles.bar}>
        {picker}
        <LanguageSelect languages={languages} />
        <button type="button" className={buttons.button} onClick={() => setDialog("order")}>
          <ListOrdered size={14} aria-hidden="true" />
          {t("flowCode.order")}
        </button>
        <div className={styles.space}>{compact && lines}</div>
        {edited?.draft && (
          <button type="button" className={buttons.button} onClick={edited.regenerate}>
            <RotateCcw size={14} aria-hidden="true" />
            {t("code.regenerate")}
          </button>
        )}
        {actions.map(({ icon: Icon, label, hint, disabled, onClick }) => (
          <button
            key={label}
            type="button"
            className={compact ? buttons.icon : buttons.button}
            aria-label={compact ? label : undefined}
            title={compact ? [label, hint].filter(Boolean).join(" · ") : hint}
            disabled={disabled}
            onClick={onClick}
          >
            <Icon size={compact ? 16 : 14} aria-hidden="true" />
            {!compact && label}
          </button>
        ))}
      </div>
      {copied && <p role="status" className={styles.said}>{t(copied === "ok" ? "code.copied" : "code.copyFailed")}</p>}
      {code && <Notices code={code} source={source} titles={titles} only={only ? step : null} edited={edited} />}
      {!compact && lines}
      <div className={styles.editor}>
        {!source.document.definition.nodes.length ? <p className={codeStyles.state}>{t("flowCode.empty")}</p>
          : !code ? <Waits query={query} source={source} titles={titles} />
          : only && step && !own ? <p className={codeStyles.state}>{t("flowCode.stepNoLines", { name: titles(step.node, step.inside) })}</p>
          : (
            <CodeEditor
              value={text}
              language={code.language}
              label={t("flowCode.editorLabel", { language: code.label, name })}
              readOnly={!edited}
              mark={span ? { first: span.first, last: span.last } : null}
              onChange={edited?.edit}
            />
          )}
      </div>
      {dialog === "order" && <OrderDialog document={source.document} titles={titles} onSave={onOrder} onClose={() => setDialog(null)} />}
      {dialog === "script" && language && (
        <SaveScriptDialog code={text} language={language} datasetId={null} defaultName={fileName(name)} onClose={() => setDialog(null)} />
      )}
      {dialog === "notebook" && language && (
        <WorkflowNotebookDialog language={language} source={source} part={part} defaultName={fileName(name)} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}
