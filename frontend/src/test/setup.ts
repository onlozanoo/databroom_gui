import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom does no layout: give the virtualized table's scroll area a viewport so it renders rows.
for (const [property, size] of [["clientHeight", 600], ["clientWidth", 1200]] as const) {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, property);
  Object.defineProperty(HTMLElement.prototype, property, {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute("data-virtual-scroll") ? size : (original?.get?.call(this) ?? 0);
    },
  });
}

// jsdom has no layout for ranges either; CodeMirror measures text with them.
const emptyRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects ??= emptyRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect(0, 0, 0, 0);

afterEach(() => {
  cleanup();
  localStorage.clear();
});
