import { describe, expect, it } from "vitest";

import i18n from "../../i18n";
import { draftOf, jsonFault, newDraft, outcomeText, readRules, ruleOf, rulesJson, ruleText, ruleTypes, type Rule, type RuleDraft } from "./rules";

const t = i18n.getFixedT("en");
/** A rule of that type with what is typed in its form. */
const typed = (type: string, change: Partial<RuleDraft>, use: "assert" | "validate" = "assert", isText?: (name: string) => boolean) =>
  ruleOf({ ...newDraft(type, use), ...change }, use, undefined, isText);

describe("the rules in their form", () => {
  it.each<[Rule, "assert" | "validate"]>([
    [{ type: "not_null", column: "a", limits: { critical: 0 } }, "assert"],
    [{ type: "not_null", name: "Filled", columns: ["a", "b"], limits: { warning: 1, critical: 5 } }, "assert"],
    [{ type: "completeness", column: "a", threshold: 0.95 }, "validate"],
    [{ type: "unique", columns: ["a"], limits: { info: 2.5 } }, "assert"],
    [{ type: "in_set", column: "a", values: ["x", 1, true], allow_null: false, max_failed_pct: 3 }, "validate"],
    [{ type: "range", column: "a", min: 0, max: { expr: "limit * 2" }, inclusive: "left" }, "validate"],
    [{ type: "range", column: "a", min: { date: "2026-01-01" }, limits: { warning: 0 } }, "assert"],
    [{ type: "regex", column: "a", pattern: "[A-Z]+", full: false }, "validate"],
    [{ type: "dtype", column: "a", expected: "numeric" }, "validate"],
    [{ type: "rule", expr: "a > b" }, "validate"],
    [{ type: "temporal_order", start: "a", end: "b", strict: true, allow_null: false }, "validate"],
    [{ type: "monotonic", column: "a", decreasing: true, order_by: ["b"], group_by: ["c"] }, "validate"],
    [{ type: "compare", a: "a", b: "b", tolerance: 0.01, relative: true }, "validate"],
    [{ type: "referential", columns: ["a"], other: "clients", other_columns: ["id"] }, "validate"],
    [{ type: "table", name: "It has rows", expr: "n_rows > 0", severity: "critical" }, "assert"],
    [{ type: "not_null", column: "a", from_the_future: 1 }, "validate"], // what the form does not know stays
  ])("keeps %o as it was", (rule, use) => {
    expect(ruleOf(draftOf(rule, use), use, rule)).toEqual({ rule });
  });

  it("asks for what is missing or wrong", () => {
    expect(typed("not_null", {}).errors).toEqual({ columns: "required" });
    expect(typed("in_set", { columns: ["a"] }).errors).toEqual({ values: "required" });
    expect(typed("range", { columns: ["a"] }).errors).toEqual({ min: "oneLimit" });
    expect(typed("range", { columns: ["a"], min: { text: "x", kind: "number" }, max: { text: "x", kind: "date" } }).errors)
      .toEqual({ min: "number", max: "date" });
    expect(typed("table", {}).errors).toEqual({ expr: "required" });
    expect(typed("compare", { a: "a", tolerance: "-1" }).errors).toEqual({ b: "required", tolerance: "number" });
    expect(typed("referential", { columns: ["a", "b"], other: "c", other_columns: "x" }).errors).toEqual({ other_columns: "sameLength" });
    const limits = (warning: string, critical: string) =>
      typed("unique", { columns: ["a"], outcome: "both", limits: { warning, critical, info: "0" } });
    expect(limits("5", "5").errors).toEqual({ critical: "order" });
    expect(limits("", "101").errors).toEqual({ warning: "number", critical: "percentage" });
    expect(limits("0", "2,5").rule?.limits).toEqual({ warning: 0, critical: 2.5 });
  });

  it("reads each value as what its column has", () => {
    const values = { columns: ["code"], values: "10\n 20 \n\n10" };
    expect(typed("in_set", values).rule?.values).toEqual([10, 20]);
    expect(typed("in_set", values, "assert", () => true).rule?.values).toEqual(["10", "20"]);
  });

  it("keeps percentages without the noise of the numbers", () => {
    expect(draftOf({ type: "completeness", column: "a", threshold: 0.07 }, "validate").threshold).toBe("7");
    expect(typed("completeness", { columns: ["a"], threshold: "99.9" }).rule).toEqual({ type: "completeness", column: "a", threshold: 0.999 });
  });

  it("offers a condition on the whole table only where it is understood", () => {
    expect(ruleTypes("validate")).not.toContain("table");
    expect(ruleTypes("assert", ["unique", "table", "new_one"])).toEqual(["unique", "table"]);
  });

  it("says a rule and its consequence in words", () => {
    expect(ruleText(t, { type: "range", column: "a", min: { date: "2026-01-01" } })).toBe("a: from 2026-01-01");
    expect(ruleText(t, { type: "in_set", columns: ["a", "b"], values: ["x", 1] })).toBe("a, b: only x, 1");
    expect(ruleText(t, { type: "table", expr: "n_rows > 0" })).toBe("n_rows > 0");
    expect(ruleText(t, { type: "new_one" })).toBe("new_one");
    expect(outcomeText(t, { type: "unique" }, "assert")).toBe("Stops");
    expect(outcomeText(t, { type: "unique", limits: { warning: 0, critical: 5 } }, "assert")).toBe("Warns · Stops when more than 5% fails");
    expect(outcomeText(t, { type: "table", severity: "warning" }, "assert")).toBe("Warns");
    expect(outcomeText(t, { type: "unique" }, "validate")).toBe("");
  });
});

describe("the rules as JSON", () => {
  it("reads back what it writes", () => {
    const rules = [{ type: "table", expr: "a > 'é\"\\n'" }, { type: "in_set", column: "a", values: [1, -2.5e3, null, true] }];
    expect(readRules(rulesJson(rules))).toEqual({ rules });
    expect(readRules("[]")).toEqual({ rules: [] });
  });

  it("says where it is wrong", () => {
    expect(readRules('[\n  {"type": "unique",}\n]')).toEqual({ fault: { line: 2, column: 21, at: 22 } });
    expect(jsonFault("")).toBe(0);
    expect(jsonFault("[1, 2")).toBe(5);
    expect(jsonFault('[{"a" 1}]')).toBe(6);
    expect(jsonFault("[1] x")).toBe(4);
    expect(jsonFault("[01]")).toBe(2);
  });

  it("agrees with the browser on what is JSON", () => {
    const texts = ["{}", "[ ]", '{"a": [1, {"b": null}]}', "[1,]", "{a: 1}", "'a'", '"\\u00e9"', '"\\x"', "nul", "1.", "-0.5", "+1", '"a\nb"'];
    for (const text of texts) {
      let valid = true;
      try {
        JSON.parse(text);
      } catch {
        valid = false;
      }
      expect(jsonFault(text) === null, text).toBe(valid);
    }
  });

  it("tells JSON that is not a list of rules", () => {
    for (const text of ["{}", "[1]", '[{"column": "a"}]', "null"]) expect(readRules(text)).toEqual({ fault: null });
  });
});
