import { describe, expect, it } from "vitest";

import { draftOf, readParameter } from "./ParameterFields";
import { fits, readDraft, toDraft, typeOf, withParameter } from "./values";

const typed = (text: string) => ({ text, empty: false });

describe("a value that is typed", () => {
  it("is of the type of its parameter, or says why not", () => {
    expect(readDraft({ type: "float" }, typed("1.5"))).toEqual({ value: 1.5 });
    expect(readDraft({ type: "float" }, typed("1,5"))).toEqual({ value: 1.5 });
    expect(readDraft({ type: "float" }, typed("x")).error).toEqual({ code: "number" });
    expect(readDraft({ type: "integer" }, typed("1.5")).error).toEqual({ code: "integer" });
    expect(readDraft({ type: "integer" }, typed("")).error).toEqual({ code: "required" });
    expect(readDraft({ type: "bool" }, typed("false"))).toEqual({ value: false });
    expect(readDraft({ type: "date" }, typed("2026-12-31"))).toEqual({ value: "2026-12-31" });
    expect(readDraft({ type: "string" }, typed(""))).toEqual({ value: "" });
    expect(readDraft({ type: "string" }, typed(" 12 "))).toEqual({ value: " 12 " });
  });

  it("keeps to the limits, and can be null", () => {
    expect(readDraft({ type: "float", min: 0 }, typed("-1")).error).toEqual({ code: "min", limit: 0 });
    expect(readDraft({ type: "date", max: "2026-06-30" }, typed("2026-07-01")).error).toEqual({ code: "max", limit: "2026-06-30" });
    expect(readDraft({ type: "integer" }, { text: "7", empty: true })).toEqual({ value: null });
    expect([toDraft(null), toDraft(undefined), toDraft(false)]).toEqual([
      { text: "", empty: true }, { text: "", empty: false }, { text: "false", empty: false },
    ]);
  });

  it("goes only where its type is taken; a whole number is also a number", () => {
    expect([fits("integer", ["float"]), fits("float", ["integer"]), fits("string", ["string"])]).toEqual([true, false, true]);
    expect([typeOf(true), typeOf(3), typeOf(3.5), typeOf("x")]).toEqual(["bool", "integer", "float", "string"]);
  });
});

describe("a parameter that is written", () => {
  it("has only what was said of it, and keeps what this version does not know", () => {
    const read = (change: object, from = {}) => readParameter({ ...draftOf(from), id: "low", ...change });
    expect(read({ value: typed("10") }).parameter).toEqual({ id: "low", type: "float", default: 10 });
    expect(read({ own: false, type: "date" }).parameter).toEqual({ id: "low", type: "date" });
    expect(read({ type: "string", value: typed("a"), choices: "a\n b \n", nullable: true, locked: true }).parameter)
      .toEqual({ id: "low", type: "string", default: "a", choices: ["a", "b"], nullable: true, locked: true });
    const kept = { id: "low", type: "integer", default: 3, min: 1, unit: "days", required: false } as const;
    expect(readParameter(draftOf(kept)).parameter).toEqual(kept);
  });

  it("says what is wrong with each field", () => {
    const wrong = readParameter({ ...draftOf(), min: "x", value: typed("") });
    expect(wrong.parameter).toBeNull();
    expect(wrong.errors).toEqual({ id: { code: "required" }, min: { code: "number" }, value: { code: "required" } });
    expect(readParameter({ ...draftOf(), id: "low", min: "5", value: typed("1") }).errors).toEqual({ value: { code: "min", limit: 5 } });
  });

  it("takes the place of the one of its name", () => {
    const [a, b] = [{ id: "a", type: "float" }, { id: "b", type: "float" }] as const;
    expect(withParameter([a, b], { ...a, default: 1 })).toEqual([{ ...a, default: 1 }, b]);
    expect(withParameter([a], b)).toEqual([a, b]);
  });
});
