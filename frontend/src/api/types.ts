/** Shapes returned by the FastAPI backend (src/databroom_gui/api/routes). */

export interface Health {
  status: "ok";
  gui_version: string;
  core_version: string;
  languages: Record<string, string>;
}

export interface OperationParam {
  name: string;
  kind: string;
  required: boolean;
  default: unknown;
  choices: unknown[];
  nullable: boolean;
  help: string;
}

/** One entry of the Core operation registry (OperationSpec.describe()). */
export interface Operation {
  name: string;
  category: string;
  category_label: string;
  kind: string;
  summary: string;
  preset: boolean;
  legacy: boolean;
  order_sensitive: boolean;
  params: OperationParam[];
  example: Record<string, unknown> | null;
}
