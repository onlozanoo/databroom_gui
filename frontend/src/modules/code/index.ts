import { FileCode2 } from "lucide-react";
import { lazy } from "react";

import { CODE_MODULE_ID } from "../../code/store";
import type { ModuleDefinition } from "../types";

// loaded the first time the module is opened (the shell shows them inside Suspense)
const CodeModule = lazy(() => import("./CodeModule").then((module) => ({ default: module.CodeModule })));
const CodeContext = lazy(() => import("./CodeContext").then((module) => ({ default: module.CodeContext })));

export const codeModule: ModuleDefinition = {
  id: CODE_MODULE_ID,
  titleKey: "modules.code.title",
  descriptionKey: "modules.code.description",
  icon: FileCode2,
  Main: CodeModule,
  Context: CodeContext,
};
