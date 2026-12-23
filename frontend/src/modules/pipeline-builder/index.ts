import { Workflow } from "lucide-react";
import { lazy } from "react";

import type { ModuleDefinition } from "../types";

// loaded the first time the module is opened, with the graph library it draws with
const PipelineBuilder = lazy(() => import("./PipelineBuilder").then((module) => ({ default: module.PipelineBuilder })));

export const pipelineBuilderModule: ModuleDefinition = {
  id: "pipeline-builder",
  titleKey: "modules.pipelineBuilder.title",
  descriptionKey: "modules.pipelineBuilder.description",
  icon: Workflow,
  Main: PipelineBuilder,
  panelStartsCollapsed: true,
};
