import type { Operation } from "../../../api/types";
import { isOffered } from "../../../operations/form";

export type MenuId = "clean" | "transform" | "combine";

/** Toolbar menus and the Core categories each one shows, in order (DESIGN_GUIDE section 6). */
export const MENU_CATEGORIES: Record<MenuId, string[]> = {
  clean: ["selection", "cleaning", "standardization", "structure"],
  transform: ["transformation", "aggregation", "time_series"],
  combine: ["integration"],
};

export interface MenuGroup {
  category: string;
  label: string;
  operations: Operation[];
}

/** Offered operations of a menu grouped by category; catalog operations before the original (legacy) ones. */
export function menuGroups(menu: MenuId, operations: Operation[]): MenuGroup[] {
  return MENU_CATEGORIES[menu]
    .map((category) => {
      const items = operations.filter((operation) => operation.category === category && isOffered(operation));
      return {
        category,
        label: items[0]?.category_label ?? category,
        operations: [...items.filter((item) => !item.legacy), ...items.filter((item) => item.legacy)],
      };
    })
    .filter((group) => group.operations.length > 0);
}
