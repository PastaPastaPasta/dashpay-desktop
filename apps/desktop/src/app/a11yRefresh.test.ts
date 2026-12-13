import { describe, expect, it } from "vitest";
import { inertLifted, refreshSubtree } from "./a11yRefresh";

function element(attrs: Record<string, string> = {}) {
  const a = new Map(Object.entries(attrs));
  return {
    nodeType: 1,
    hasAttribute: (k: string) => a.has(k),
    getAttribute: (k: string) => a.get(k) ?? null,
    setAttribute: (k: string, v: string) => void a.set(k, v),
    removeAttribute: (k: string) => void a.delete(k),
  } as unknown as Element;
}

describe("a11y refresh (Android WebView)", () => {
  it("names only the elements whose inert came off and stayed off", () => {
    const lifted = element();
    const relocked = element({ inert: "" });
    const added = element({ inert: "" });
    const records = [
      { oldValue: "", target: lifted },
      { oldValue: "", target: relocked },
      { oldValue: null, target: added },
      { oldValue: "", target: { nodeType: 3 } as unknown as Node },
    ];
    expect(inertLifted(records)).toEqual([lifted]);
  });

  it("hides the subtree for two frames, and leaves an aria-hidden it did not set", () => {
    const frames: (() => void)[] = [];
    const frame = (run: () => void) => void frames.push(run);
    const el = element();
    refreshSubtree(el, frame);
    expect(el.getAttribute("aria-hidden")).toBe("true");
    frames.shift()!();
    expect(el.getAttribute("aria-hidden")).toBe("true");
    frames.shift()!();
    expect(el.hasAttribute("aria-hidden")).toBe(false);

    const hidden = element({ "aria-hidden": "true" });
    refreshSubtree(hidden, frame);
    expect(frames).toHaveLength(0);
    expect(hidden.getAttribute("aria-hidden")).toBe("true");
  });
});
