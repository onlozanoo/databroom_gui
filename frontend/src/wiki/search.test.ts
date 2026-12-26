import { describe, expect, it } from "vitest";

import type { Page } from "./pages";
import { find, partsOf } from "./search";

const page = (id: string, text: string): Page => ({ id, title: /^# (.*)/.exec(text)![1], text });
const parts = partsOf([
  page("one", "# Primera\n\nUn **origen** lee una tabla. ![Una foto](../images/es/x-light.webp)\n\n<!-- example: x -->\n"),
  page("two", [
    "# Segunda", "", "Antes de todo.", "", '<a id="join"></a>', "", "## Unir tablas", "", "*Unir* (`join`) junta [dos](one.md#x) filas:", "",
    "| Ciudad | Total |", "|---|---:|", "| Bogotá | 10 |", "", "```python", "a * b * c", "```", "", '<a id="end"></a>', "", "### Al final", "",
    `La condición ${"larga ".repeat(40)}acaba en ÁREA y ${"sigue ".repeat(40)}`,
  ].join("\r\n")),
]);

describe("looking for something in a guide", () => {
  it("looks at each part of a page, and at what it says and not at how it is written", () => {
    expect(parts.map(({ page: id, anchor, heading, text }) => [id, anchor, heading, text.slice(0, 80)])).toEqual([
      ["one", undefined, "Primera", "Un origen lee una tabla. Una foto"],
      ["two", undefined, "Segunda", "Antes de todo."],
      ["two", "join", "Unir tablas", "Unir (join) junta dos filas: Ciudad Total Bogotá 10 a * b * c"],
      ["two", "end", "Al final", expect.stringMatching(/^La condición larga/)],
    ]);
  });

  it("finds the parts with every word, without minding accents or capitals", () => {
    const places = (wanted: string) => find(parts, wanted).map(({ page: id, anchor }) => [id, anchor]);
    expect(places("BOGOTA unir")).toEqual([["two", "join"]]);
    expect(places("bogotá origen")).toEqual([]);
    expect(places("  ")).toEqual([]);
    expect(places("condicio\u0301n")).toEqual([["two", "end"]]);
  });

  it("puts first what is about it, and shows what is around", () => {
    expect(find(parts, "tabla").map(({ heading }) => heading)).toEqual(["Unir tablas", "Primera"]);
    const [{ around }] = find(parts, "area");
    expect(around[1]).toBe("ÁREA");
    expect(around[0]).toMatch(/^… (larga )+acaba en $/);
    expect(around[2]).toMatch(/^ y (sigue )+…$/);
    expect(find(parts, "segunda")[0].around).toEqual(["", "", "Antes de todo."]);
  });
});
