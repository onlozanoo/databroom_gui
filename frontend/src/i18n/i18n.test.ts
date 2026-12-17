import { describe, expect, it } from "vitest";

import en from "./locales/en";
import es from "./locales/es";

function keys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key));
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/{{\s*(\w+)\s*}}/g)].map((match) => match[1]).sort();
}

function lookup(messages: unknown, key: string): string {
  return key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], messages) as string;
}

describe("translations", () => {
  it("have the same keys in Spanish and English", () => {
    expect(keys(en).sort()).toEqual(keys(es).sort());
  });

  it("have no empty texts", () => {
    for (const messages of [es, en]) {
      for (const key of keys(messages)) expect(lookup(messages, key), key).not.toBe("");
    }
  });

  it("use the same placeholders in both languages", () => {
    for (const key of keys(es)) {
      expect(placeholders(lookup(en, key)), key).toEqual(placeholders(lookup(es, key)));
    }
  });
});
