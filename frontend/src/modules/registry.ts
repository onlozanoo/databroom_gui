import { codeModule } from "./code";
import { dataCleaningModule } from "./data-cleaning";
import type { ModuleDefinition } from "./types";

export const MODULES: readonly ModuleDefinition[] = [dataCleaningModule, codeModule];

export const DEFAULT_MODULE_ID = dataCleaningModule.id;

export function findModule(id: string | undefined): ModuleDefinition | undefined {
  return MODULES.find((module) => module.id === id);
}
