/**
 * What React Flow needs of a browser that jsdom does not have: sizes of the elements and their observer. Only the
 * tests of the canvas import it: elsewhere there is no layout.
 */
import { afterAll, beforeAll } from "vitest";

class Observer {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    this.callback([{ target, contentRect: target.getBoundingClientRect() } as ResizeObserverEntry], this as ResizeObserver);
  }
  unobserve() {}
  disconnect() {}
}

class Matrix {
  m22: number;
  constructor(transform?: string) {
    this.m22 = Number(transform?.match(/scale\(([\d.]+)\)/)?.[1] ?? 1);
  }
}

const sizes = { offsetWidth: 200, offsetHeight: 60 } as const;
const originals = new Map<string, PropertyDescriptor | undefined>();

// set once for the file: the tests unstub the globals they stub themselves
const globals = globalThis as unknown as Record<string, unknown>;

beforeAll(() => {
  globals.ResizeObserver = Observer;
  globals.DOMMatrixReadOnly = Matrix;
  for (const [property, size] of Object.entries(sizes)) {
    originals.set(property, Object.getOwnPropertyDescriptor(HTMLElement.prototype, property));
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, get: () => size });
  }
  (SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox = () => new DOMRect(0, 0, 0, 0);
});

afterAll(() => {
  delete globals.ResizeObserver;
  delete globals.DOMMatrixReadOnly;
  for (const [property, original] of originals) {
    if (original) Object.defineProperty(HTMLElement.prototype, property, original);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[property];
  }
});
