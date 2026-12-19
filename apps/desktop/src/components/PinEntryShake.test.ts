// A refused PIN's dots shake filled, then go: the entry itself is empty from the refusal on (no
// digit kept, `count` 0); only a number of dots to draw (`kept`) outlives it, until the next key,
// the shake's end, `reset`, a fallback, or the app being left. Under reduced motion none is kept.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../app/device", () => ({ device: { haptic: () => {}, info: { os: "ios", mobile: true } } }));

import { usePinEntry, type PinEntry } from "./PinPad";
import { appBack, appLeft } from "./sheetExit";

let entry: PinEntry;
const submitted: string[] = [];
let accept = false;
function Probe() {
  entry = usePinEntry({
    active: false,
    onComplete: (pin) => {
      submitted.push(pin);
      return accept;
    },
  });
  return null;
}

let root: Root;
let reduced = false;
const docListeners = new Map<string, () => void>();
const turn = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const type = async (digits: string) => {
  for (const d of digits) await act(async () => entry.press(d));
  await turn();
};

describe("a refused PIN's kept dots", () => {
  beforeEach(async () => {
    const noop = () => {};
    vi.stubGlobal("window", { HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop, setTimeout, clearTimeout });
    vi.stubGlobal("document", {
      addEventListener: (type: string, fn: () => void) => docListeners.set(type, fn),
      removeEventListener: (type: string) => docListeners.delete(type),
      visibilityState: "visible",
    });
    vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    reduced = false;
    accept = false;
    submitted.length = 0;
    docListeners.clear();
    root = createRoot({ nodeType: 1, tagName: "DIV", textContent: "", ownerDocument: { addEventListener: noop, removeEventListener: noop }, addEventListener: noop, removeEventListener: noop } as unknown as Element);
    await act(async () => root.render(createElement(Probe)));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it("keep six dots to draw while the entry itself is empty", async () => {
    await type("135791");
    expect(submitted).toHaveLength(1);
    expect(entry.shake).toBe(1);
    expect(entry.refused).toBe(true);
    expect(entry.count).toBe(0);
    expect(entry.kept).toBe(6);
  });

  it("give way to the next digit, which starts a new entry of its own", async () => {
    await type("135791");
    await type("2");
    expect(entry.kept).toBe(0);
    expect(entry.count).toBe(1);
    // Nothing of the refused entry is in the next one: six new digits make the whole PIN.
    accept = true;
    await type("46802");
    expect(submitted[1]).toBe("246802");
  });

  it("go at the shake's end", async () => {
    await type("135791");
    await act(async () => entry.settle());
    expect(entry.kept).toBe(0);
    expect(entry.count).toBe(0);
  });

  it("go by a fallback when the shake's end never comes", async () => {
    await type("135791");
    await act(async () => new Promise((r) => setTimeout(r, 450)));
    expect(entry.kept).toBe(0);
  });

  it("go with a reset (the biometric key, a scan's answer)", async () => {
    await type("135791");
    await act(async () => entry.reset());
    expect(entry.kept).toBe(0);
    expect(entry.refused).toBe(false);
  });

  it("go at once when the app is left", async () => {
    await type("135791");
    expect(entry.kept).toBe(6);
    await act(async () => appLeft());
    expect(entry.kept).toBe(0);
    appBack();
  });

  it("are never kept under reduced motion: the dots clear as before", async () => {
    reduced = true;
    await type("135791");
    expect(entry.shake).toBe(1);
    expect(entry.kept).toBe(0);
    expect(entry.count).toBe(0);
  });
});
