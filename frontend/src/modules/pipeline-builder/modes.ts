/** The icon of each mode of a ``switch``: on the canvas, in its settings and where it is added from. */
import { ListOrdered, Tags, type LucideIcon } from "lucide-react";

import type { SwitchMode } from "./decisions";

export const MODE_ICONS: Record<SwitchMode, LucideIcon> = { value: Tags, conditions: ListOrdered };
