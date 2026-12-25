/** The code of a workflow in the Code module: its steps, in the order of the script, beside the code, which can be edited. */
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Workflow as WorkflowIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useProject } from "../../api/projects";
import { useOperations } from "../../api/queries";
import type { ProjectState } from "../../api/types";
import { useSaveOrder, useWorkflowCode, WHOLE, type CodePart, type CodeSource } from "../../api/workflowCode";
import { useWorkflow, useWorkflowOrigins, workflowKey, type Workflow } from "../../api/workflows";
import { titlesOf } from "../../code/nodeTitle";
import { draftKey, useCodeWorkspace, workflowDraftKey } from "../../code/store";
import { useDraft } from "../../code/useCode";
import { WorkflowCodeView, type CodeStep } from "../../code/WorkflowCodeView";
import codeStyles from "../../code/WorkflowCode.module.css";
import { errorText } from "../../i18n/errors";
import forms from "../../ui/forms.module.css";
import type { WorkflowPlace } from "../../workspace/links";
import { useWorkspaceDialogs } from "../../workspace/store";
import styles from "./CodeModule.module.css";

export type WorkflowEntry = NonNullable<ProjectState["manifest"]["workflows"]>[number];

/** The workflow chosen as the source of the code, while it is in the project. */
export function useWorkflowChoice(): { entry: WorkflowEntry; part: CodePart } | null {
  const chosen = useCodeWorkspace((state) => state.codeWorkflow);
  const entry = useProject().data?.manifest.workflows?.find((item) => item.id === chosen?.id);
  return entry && chosen ? { entry, part: chosen.part } : null;
}

interface WorkflowSourceProps {
  project: ProjectState;
  entry: WorkflowEntry;
  part: CodePart;
  /** What is shown in place of the code of the workflow: an open script. */
  script: ReactNode;
  /** Of the tab that names what is shown. */
  tab: string;
}

export function WorkflowSource(props: WorkflowSourceProps) {
  const { t } = useTranslation();
  const { project, entry } = props;
  const client = useQueryClient();
  const saved = useWorkflow(project.path, entry.id);
  const origins = useWorkflowOrigins(project);
  // what the project gives to the workflow can change what it is
  const known = useRef(origins);
  useEffect(() => {
    if (known.current === origins) return;
    known.current = origins;
    void client.invalidateQueries({ queryKey: workflowKey(project.path, entry.id), exact: true });
  }, [origins, client, project.path, entry.id]);
  if (!saved.data) {
    return saved.isError ? <p role="alert" className={styles.alert}>{errorText(t, saved.error)}</p>
      : <p role="status" className={styles.muted}>{t("common.loading")}</p>;
  }
  return <Loaded {...props} workflow={saved.data} origins={origins} />;
}

function Loaded({ project, entry, part: asked, script, tab, workflow, origins }: WorkflowSourceProps & {
  workflow: Workflow; origins: readonly unknown[];
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const language = useCodeWorkspace((state) => state.language);
  const showWorkflow = useCodeWorkspace((state) => state.showWorkflow);
  const engine = useWorkspaceDialogs((state) => state.defaultEngine);
  const operations = useOperations(i18n.resolvedLanguage ?? "en").data;
  const [chosen, setChosen] = useState<CodeStep | null>(null);
  const saveOrder = useSaveOrder(project.path, entry.id);

  const { document } = workflow;
  const { nodes } = document.definition;
  const titles = useMemo(() => titlesOf(t, document, operations ?? []), [t, document, operations]);
  // a step that is no longer there cannot be asked for
  const part = asked.targets.every((id) => nodes.some((node) => node.id === id)) ? asked : WHOLE;
  const settle = useCallback(
    async () => client.getQueryData<Workflow>(workflowKey(project.path, entry.id))?.revision ?? null, [client, project.path, entry.id],
  );
  const source: CodeSource = { project: project.path, id: entry.id, document, origins, engine, settle };
  const query = useWorkflowCode(source, part, language);
  const edited = useDraft(draftKey(workflowDraftKey(entry.id, part), language), query.data?.code);
  // one that is not in the part shown is not seen
  const step = chosen && (!query.data || query.data.order.nodes.includes(chosen.inside ?? chosen.node)) ? chosen : null;
  const named = part.targets.map((id) => titles(id)).join(", ");
  const valueOf = (item: CodePart) => `${item.scope}|${item.targets.join("|")}`;
  const upTo = nodes.map((node): CodePart => ({ scope: "until", targets: [node.id] }));
  const other = part.scope !== "all" && !upTo.some((item) => valueOf(item) === valueOf(part));
  const place: WorkflowPlace = { workflow: entry.id, node: step?.inside ?? step?.node ?? (part.targets.length === 1 ? part.targets[0] : undefined) };
  return (
    <div className={`${styles.columns} ${styles.noPreview}`}>
      <Steps
        query={query}
        titles={titles}
        chosen={step}
        onChoose={(next) => setChosen(step?.node === next.node && step.inside === next.inside ? null : next)}
      />
      <div id="code-tabpanel" role="tabpanel" aria-labelledby={tab} className={styles.code}>
        {script ?? (
          <WorkflowCodeView
            source={source}
            query={query}
            part={part}
            name={part.targets.length === 1 ? named : entry.name}
            titles={titles}
            step={step}
            edited={edited}
            onOrder={(preference) => saveOrder.mutateAsync(preference)}
            picker={(
              <select
                className={`${forms.input} ${codeStyles.picker}`}
                aria-label={t("flowCode.shown")}
                value={valueOf(part)}
                onChange={(event) => {
                  const [scope, ...targets] = event.target.value.split("|");
                  showWorkflow({ id: entry.id, part: scope === "all" ? WHOLE : { scope: scope as CodePart["scope"], targets } });
                }}
              >
                <option value={valueOf(WHOLE)}>{t("flowCode.shown_all")}</option>
                {other && <option value={valueOf(part)}>{t(`flowCode.shown_${part.scope}`, { name: named, total: part.targets.length })}</option>}
                <optgroup label={t("flowCode.upTo")}>
                  {upTo.map((item) => <option key={valueOf(item)} value={valueOf(item)}>{titles(item.targets[0])}</option>)}
                </optgroup>
              </select>
            )}
            action={{
              icon: WorkflowIcon, label: t("links.openWorkflow"),
              onClick: () => void navigate("/m/pipeline-builder", { state: place }),
            }}
          />
        )}
      </div>
    </div>
  );
}

/** The steps the script does, in its order, and those inside each loop. Choosing one marks its lines. */
function Steps({ query, titles, chosen, onChoose }: {
  query: ReturnType<typeof useWorkflowCode>; titles: ReturnType<typeof titlesOf>; chosen: CodeStep | null; onChoose: (step: CodeStep) => void;
}) {
  const { t } = useTranslation();
  const code = query.data;
  const item = ({ node, inside }: CodeStep, number: number | null) => {
    const fails = code!.problems.some((problem) => problem.node === node && problem.inside === inside);
    return (
      <li key={`${inside} ${node}`} className={inside === null ? undefined : codeStyles.inner}>
        <button
          type="button"
          className={styles.step}
          aria-current={chosen?.node === node && chosen.inside === inside ? "step" : undefined}
          onClick={() => onChoose({ node, inside })}
        >
          {number !== null && <span className={styles.stepNumber}>{number}</span>}
          <span className={styles.stepName}>{titles(node, inside)}</span>
          {fails && <AlertTriangle size={14} className={styles.failing} aria-label={t("flowCode.notWritten")} />}
        </button>
      </li>
    );
  };
  return (
    <nav className={styles.steps} aria-label={t("modules.code.steps")}>
      <h2 className={styles.columnTitle}>{t("modules.code.steps")}</h2>
      {code && (
        <ol className={styles.stepList}>
          {code.order.nodes.flatMap((node, index) => [
            item({ node, inside: null }, index + 1),
            ...code.spans.filter((span) => span.inside === node).map((span) => item(span, null)),
          ])}
        </ol>
      )}
      {query.writing && <p className={styles.muted}>{t("modules.code.loadingSteps")}</p>}
    </nav>
  );
}
