// A covered pad takes no hardware key (the in-place credential step): stand-in elements, no DOM.

import { describe, expect, it } from "vitest";
import { padCovered } from "./PinPad";

/** A pad under `inert` (or not) inside `dialog`, with `open` the document's open dialogs in order. */
function pad(inert: boolean, dialog: object | null, open: object[]): HTMLElement {
  return {
    closest: (sel: string) => (sel === "[inert]" ? (inert ? {} : null) : dialog),
    ownerDocument: { querySelectorAll: () => open },
  } as unknown as HTMLElement;
}

describe("padCovered", () => {
  const review = {};
  const above = {};

  it("is covered in inert content, or in a sheet another sheet is open over", () => {
    expect(padCovered(pad(true, null, []))).toBe(true);
    expect(padCovered(pad(false, review, [review, above]))).toBe(true);
  });

  it("takes keys in the top sheet, on a page, and with no pad drawn", () => {
    expect(padCovered(pad(false, above, [review, above]))).toBe(false);
    expect(padCovered(pad(false, null, [review]))).toBe(false);
    expect(padCovered(null)).toBe(false);
  });
});
