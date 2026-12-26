/** Where the guide explains what is on the canvas: the names of ``topics`` in its ``wiki.json``. */
import type { WorkflowNode } from "../../api/workflows";

/** The kinds in which each operation is a different thing to explain. */
const BY_OPERATION: ReadonlySet<string> = new Set(["combine", "validation"]);

export const nodeTopic = ({ kind, config }: Pick<WorkflowNode, "kind" | "config">) =>
  `node.${BY_OPERATION.has(kind) ? String(config.operation) : kind}`;
