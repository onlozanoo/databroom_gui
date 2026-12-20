import { describe, expect, it } from "vitest";

import type { Operation, OperationParam } from "../api/types";
import { OPERATIONS } from "../test/operations";
import { buildKwargs, initialValues, isOffered, jsonOrText } from "./form";
import { menuGroups } from "../modules/data-cleaning/operations/menus";

const op = (name: string) => OPERATIONS.find((item) => item.name === name)!;

function param(kind: string, extra: Partial<OperationParam> = {}): OperationParam {
  return {
    name: "p", kind, required: false, default: null, choices: [], nullable: true, help: "", min: null, max: null,
    must_exist: true, ui: {}, ...extra,
  };
}

function single(p: OperationParam): Operation {
  return { ...op("filter_rows"), params: [p] };
}

describe("operation forms", () => {
  it("offers only transform operations whose parameters all have a field", () => {
    expect(isOffered(op("rename_columns"))).toBe(true);
    expect(isOffered(op("join"))).toBe(true); // integration, menu Combine since 0.3 (dataset parameter)
    expect(isOffered(op("validate"))).toBe(false);
    expect(isOffered(op("standardize_column_names"))).toBe(false); // obsolete
  });

  it("groups menu operations by category in menu order", () => {
    expect(menuGroups("clean", OPERATIONS).map((group) => group.category)).toEqual([
      "selection", "cleaning", "standardization", "structure"]);
    const structure = menuGroups("clean", OPERATIONS).find((group) => group.category === "structure")!;
    expect(structure.operations.map((item) => item.name)).toEqual(["rename_columns", "sort_rows", "clean_columns"]);
  });

  it("starts from Core defaults and keeps only columns the data has", () => {
    expect(initialValues(op("normalize_keys"), ["id"])).toMatchObject({ columns: [], case: "upper", strip: true, zfill: "" });
    expect(initialValues(single(param("columns", { default: ["id", "gone"] })), ["id"])).toEqual({ p: ["id"] });
    expect(initialValues(single(param("mapping", { default: { a: 1 } })), [])).toEqual({ p: [["a", "1"]] });
  });

  it("reads JSON when it parses and text otherwise", () => {
    expect(jsonOrText("0")).toBe(0);
    expect(jsonOrText("true")).toBe(true);
    expect(jsonOrText('{"a": 1}')).toEqual({ a: 1 });
    expect(jsonOrText("N/A")).toBe("N/A");
  });

  it("omits values equal to the default and reports required fields", () => {
    const keys = op("normalize_keys");
    const values = initialValues(keys, ["id"]);
    expect(buildKwargs(keys, values)).toEqual({ kwargs: null, errors: { columns: { code: "required" } } });
    expect(buildKwargs(keys, { ...values, columns: ["id"], case: "lower" }).kwargs).toEqual({ columns: ["id"], case: "lower" });
  });

  it("validates numbers against their kind and bounds", () => {
    const int = single(param("int", { min: 1, max: 5 }));
    expect(buildKwargs(int, { p: "2.5" }).errors.p).toEqual({ code: "integer" });
    expect(buildKwargs(int, { p: "0" }).errors.p).toEqual({ code: "min", limit: 1 });
    expect(buildKwargs(int, { p: "9" }).errors.p).toEqual({ code: "max", limit: 5 });
    expect(buildKwargs(int, { p: "3" }).kwargs).toEqual({ p: 3 });
    expect(buildKwargs(single(param("float")), { p: "abc" }).errors.p).toEqual({ code: "number" });
    expect(buildKwargs(single(param("float")), { p: "" }).kwargs).toEqual({});
  });

  it("builds mappings, lists, conditions and choices", () => {
    const mapping = single(param("mapping"));
    expect(buildKwargs(mapping, { p: [["a", "x"], ["", ""], ["b", "y"]] }).kwargs).toEqual({ p: { a: "x", b: "y" } });
    expect(buildKwargs(mapping, { p: [["a", "x"], ["a", "y"]] }).errors.p).toEqual({ code: "duplicateKey" });
    expect(buildKwargs(mapping, { p: [["", "x"]] }).errors.p).toEqual({ code: "emptyKey" });
    expect(buildKwargs(single(param("list")), { p: ["0", " ", "30", "label"] }).kwargs).toEqual({ p: [0, 30, "label"] });
    const condition = single(param("condition", { required: true }));
    expect(buildKwargs(condition, { p: "amount > 0" }).kwargs).toEqual({ p: "amount > 0" });
    expect(buildKwargs(condition, { p: '["gt", "amount", 0]' }).kwargs).toEqual({ p: ["gt", "amount", 0] });
    expect(buildKwargs(condition, { p: "[oops" }).errors.p).toEqual({ code: "json" });
    const choice = single(param("choice", { choices: [1, 2], default: 1 }));
    expect(buildKwargs(choice, { p: "2" }).kwargs).toEqual({ p: 2 });
    expect(buildKwargs(choice, { p: "1" }).kwargs).toEqual({});
  });

  it("gives every offered operation of the fixture a valid initial form", () => {
    for (const operation of OPERATIONS.filter(isOffered)) {
      const { errors } = buildKwargs(operation, initialValues(operation, ["order_id", "amount"]));
      for (const error of Object.values(errors)) expect(error.code).toBe("required");
    }
  });
});
