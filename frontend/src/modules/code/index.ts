import { FileCode2 } from "lucide-react";

import { CODE_MODULE_ID } from "../../code/store";
import type { ModuleDefinition } from "../types";
import { CodeContext } from "./CodeContext";
import { CodeModule } from "./CodeModule";

export const codeModule: ModuleDefinition = {
  id: CODE_MODULE_ID,
  titleKey: "modules.code.title",
  descriptionKey: "modules.code.description",
  icon: FileCode2,
  Main: CodeModule,
  Context: CodeContext,
};
