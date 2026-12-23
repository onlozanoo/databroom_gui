import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";

/**
 * Internal module contract (not a public plugin API).
 * Modules never import each other; they share the workspace through shell services.
 */
export interface ModuleDefinition {
  /** Stable id used in the URL: /m/<id> */
  id: string;
  /** i18n key of the module name */
  titleKey: string;
  /** i18n key of a one-line description (Home > Modules) */
  descriptionKey: string;
  icon: LucideIcon;
  /** Central area */
  Main: ComponentType;
  /** Optional contextual section of the shell side panel */
  Context?: ComponentType;
  /** Wants the width: the workspace panel starts collapsed in it, and the user can open it */
  panelStartsCollapsed?: boolean;
}
