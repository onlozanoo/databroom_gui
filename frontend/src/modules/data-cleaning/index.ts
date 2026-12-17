import { Sparkles } from "lucide-react";

import type { ModuleDefinition } from "../types";
import { DataCleaningContext } from "./DataCleaningContext";
import { DataCleaningModule } from "./DataCleaningModule";

export const dataCleaningModule: ModuleDefinition = {
  id: "data-cleaning",
  titleKey: "modules.dataCleaning.title",
  descriptionKey: "modules.dataCleaning.description",
  icon: Sparkles,
  Main: DataCleaningModule,
  Context: DataCleaningContext,
};
