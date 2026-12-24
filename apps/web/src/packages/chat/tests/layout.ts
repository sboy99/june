import { fireEvent } from "@testing-library/react";
import { vi } from "vitest";

/** jsdom lays nothing out, so a virtual list would hold no rows. This gives it a flat layout. */
export const VIEWPORT = 800;
export const ROW = 100;

const isRow = (element: Element) => element.hasAttribute("data-index");

/** As tall as what it holds: a virtual list states its own height. */
function contentHeight(element: Element) {
  const sizer = element.querySelector<HTMLElement>("[data-sizer]");
  return sizer ? Number.parseFloat(sizer.style.height) : 0;
}

const scrolled = new WeakMap<Element, number>();

const properties: Record<string, PropertyDescriptor> = {
  offsetWidth: { get: () => VIEWPORT },
  offsetHeight: {
    get(this: Element) {
      return isRow(this) ? ROW : VIEWPORT;
    },
  },
  clientHeight: { get: () => VIEWPORT },
  scrollHeight: {
    get(this: Element) {
      return Math.max(contentHeight(this), VIEWPORT);
    },
  },
  scrollTop: {
    get(this: Element) {
      return scrolled.get(this) ?? 0;
    },
    set(this: Element, top: number) {
      const end = this.scrollHeight - this.clientHeight;
      const next = Math.min(Math.max(top, 0), end);
      if (next === this.scrollTop) return;
      scrolled.set(this, next);
      // A browser reports a scroll on a later tick.
      setTimeout(() => fireEvent.scroll(this), 0);
    },
  },
  scrollTo: {
    value(this: Element, { top }: ScrollToOptions) {
      if (top !== undefined) this.scrollTop = top;
    },
  },
};

/** Reports each element it is asked to watch once, on a later tick, as a browser does. */
class Watcher {
  public constructor(private readonly report: ResizeObserverCallback) {}

  public observe(target: Element) {
    const { offsetWidth: inlineSize, offsetHeight: blockSize } = target as HTMLElement;
    const contentRect = { width: inlineSize, height: blockSize };
    const entry = { target, contentRect, borderBoxSize: [{ inlineSize, blockSize }] };
    setTimeout(() => this.report([entry as unknown as ResizeObserverEntry], this), 0);
  }

  public unobserve() {}

  public disconnect() {}
}

/** Lays out the page until the returned function takes it down. */
export function stubLayout() {
  const before = Object.keys(properties).map(
    (name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const,
  );
  vi.stubGlobal("ResizeObserver", Watcher);
  for (const [name, property] of Object.entries(properties)) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, ...property });
  }
  return () => {
    vi.unstubAllGlobals();
    for (const [name, property] of before) {
      if (property) Object.defineProperty(HTMLElement.prototype, name, property);
      else Reflect.deleteProperty(HTMLElement.prototype, name);
    }
  };
}
