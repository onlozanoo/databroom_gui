/** Changing by hand the order of the steps in a script. Core checks and puts right whatever is kept. */
import type { ExportOrder, OrderPreference } from "../api/workflowCode";

/** The preference with ``chosen`` in the place ``at`` of ``order``: what is before stays, and the rest goes as it was asked. */
export function choosing(order: readonly string[], preferred: readonly string[], at: number, chosen: string): string[] {
  const first = [...order.slice(0, at), chosen];
  return [...first, ...preferred.filter((id) => !first.includes(id))];
}

export interface Move {
  nodes: string[];
  /** The step that did not let it go as far as it was asked: one it needs, or one that needs it. */
  stopped: string | null;
}

/** Put ``id`` in the place ``to``, or as near as what depends on what lets it. */
export function moving(order: Pick<ExportOrder, "nodes" | "needs">, id: string, to: number): Move {
  const from = order.nodes.indexOf(id);
  const others = order.nodes.filter((other) => other !== id);
  let at = Math.max(0, Math.min(to, others.length));
  let stopped: string | null = null;
  const stops = (other: string) => (at < from ? order.needs[id]?.includes(other) : order.needs[other]?.includes(id));
  if (at < from) {
    for (let place = from - 1; place >= at; place--) {
      if (stops(order.nodes[place])) {
        stopped = order.nodes[place];
        at = place + 1;
      }
    }
  } else {
    for (let place = from + 1; place <= at; place++) {
      if (stops(order.nodes[place])) {
        stopped = order.nodes[place];
        at = place - 1;
      }
    }
  }
  others.splice(at, 0, id);
  return { nodes: others, stopped };
}

/** Whether both ask for the same: the automatic order needs no list. */
export const sameOrder = (a: OrderPreference, b: OrderPreference): boolean =>
  a.order_mode === b.order_mode
  && (a.order_mode === "automatic" || a.preferred_order.join("|") === b.preferred_order.join("|"));
