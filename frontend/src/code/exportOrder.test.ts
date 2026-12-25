import { describe, expect, it } from "vitest";

import { choosing, moving, sameOrder } from "./exportOrder";

// a -> c, b -> d, c and d -> e
const ORDER = { nodes: ["a", "b", "c", "d", "e"], needs: { c: ["a"], d: ["b"], e: ["c", "d"] } };

describe("the order of the steps in a script", () => {
  it("a choice keeps what is before it, and what was chosen for later", () => {
    expect(choosing(["a", "b", "c", "d", "e"], [], 0, "b")).toEqual(["b"]);
    expect(choosing(["b", "a", "c", "d", "e"], ["b", "a", "d"], 2, "d")).toEqual(["b", "a", "d"]);
    expect(choosing(["b", "a", "c", "d", "e"], ["b", "d", "a"], 1, "a")).toEqual(["b", "a", "d"]);
  });

  it("a step goes where it is put when nothing stops it", () => {
    expect(moving(ORDER, "b", 0)).toEqual({ nodes: ["b", "a", "c", "d", "e"], stopped: null });
    expect(moving(ORDER, "c", 3)).toEqual({ nodes: ["a", "b", "d", "c", "e"], stopped: null });
    expect(moving(ORDER, "c", 2)).toEqual({ nodes: ORDER.nodes, stopped: null });
  });

  it("it stops right after what it needs, or before what needs it", () => {
    expect(moving(ORDER, "c", 0)).toEqual({ nodes: ["a", "c", "b", "d", "e"], stopped: "a" });
    expect(moving(ORDER, "e", 0)).toEqual({ nodes: ORDER.nodes, stopped: "d" });
    expect(moving(ORDER, "a", 4)).toEqual({ nodes: ["b", "a", "c", "d", "e"], stopped: "c" });
    expect(moving(ORDER, "d", 9)).toEqual({ nodes: ORDER.nodes, stopped: "e" });
  });

  it("two automatic orders are the same, whatever list they carry", () => {
    expect(sameOrder({ order_mode: "automatic", preferred_order: ["a"] }, { order_mode: "automatic", preferred_order: [] })).toBe(true);
    expect(sameOrder({ order_mode: "manual", preferred_order: ["a"] }, { order_mode: "manual", preferred_order: ["b"] })).toBe(false);
    expect(sameOrder({ order_mode: "manual", preferred_order: [] }, { order_mode: "assisted", preferred_order: [] })).toBe(false);
  });
});
