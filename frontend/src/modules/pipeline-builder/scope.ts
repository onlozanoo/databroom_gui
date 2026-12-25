/**
 * What is on screen and how it is changed: a workflow, or the inside of one of its loops as if it were one. Everything
 * that edits goes through it, so that nothing else has to know where it is.
 */
import { useMemo } from "react";

import type { Scalar } from "../../api/parameters";
import { checkWorkflow, type WorkflowDocument, type WorkflowGraph } from "../../api/workflows";
import { graphInside, putInside, viewOf } from "./loops";
import type { useWorkflowEditor } from "./store";

type Editor = Pick<ReturnType<typeof useWorkflowEditor>, "document" | "graph" | "read" | "edit">;

export interface Scope {
  /** The loop whose inside it is. */
  loop: string | null;
  document: WorkflowDocument | null;
  graph: WorkflowGraph | null;
  /** The document at the moment of the call. */
  read: () => WorkflowDocument | undefined;
  edit: (change: (document: WorkflowDocument) => WorkflowDocument) => void;
  /** The workflow with ``candidate``, made from what ``read`` gives, in its place. */
  whole: (candidate: WorkflowDocument) => WorkflowDocument;
  /** What Core says of ``candidate``. */
  check: (candidate: WorkflowDocument) => Promise<WorkflowGraph>;
}

/** ``value``: of the round that is seen, when it is known. */
export function useScope({ document, graph, read, edit }: Editor, loop: string | null, value?: Scalar): Scope {
  return useMemo((): Scope => {
    if (loop === null) return { loop, document, graph, read, edit, whole: (candidate) => candidate, check: checkWorkflow };
    const inside = (base: WorkflowDocument | null | undefined) => (base ? viewOf(base, loop) : null);
    const whole = (candidate: WorkflowDocument) => {
      const base = read();
      return base ? putInside(base, loop, candidate) : candidate;
    };
    return {
      loop, whole,
      document: inside(document),
      graph: document && graph ? graphInside(graph, document, loop, value) : null,
      read: () => inside(read()) ?? undefined,
      edit: (change) => edit((base) => {
        const view = inside(base);
        return view ? putInside(base, loop, change(view)) : base;
      }),
      check: async (candidate) => {
        const all = whole(candidate);
        return graphInside(await checkWorkflow(all), all, loop);
      },
    };
  }, [document, graph, read, edit, loop, value]);
}
