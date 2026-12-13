import { expect, type Locator } from "@playwright/test";

// The acceptance test for "the user can reach it": a control's whole box is on screen, inside every
// box that clips it (a sheet, its scrolling body), and nothing is drawn over any of its targets.

export type Reach = { box: { top: number; bottom: number; left: number; right: number }; clippedBy: string | null; covered: string[] };

/** Where `target` is cut off (the first clipping box it leaves, or the screen), and which of its
 * buttons (or itself, when it has none) have something else under their centre. */
export async function reach(target: Locator): Promise<Reach> {
  return target.evaluate((el) => {
    const name = (e: Element) => `${e.tagName.toLowerCase()}${(e as HTMLElement).dataset.testid ? `[${(e as HTMLElement).dataset.testid}]` : ""}.${[...e.classList].join(".")}`;
    const r = el.getBoundingClientRect();
    const box = { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    const outside = (c: { top: number; bottom: number; left: number; right: number }) =>
      box.top < c.top - 0.5 || box.bottom > c.bottom + 0.5 || box.left < c.left - 0.5 || box.right > c.right + 0.5;
    let clippedBy: string | null = outside({ top: 0, bottom: innerHeight, left: 0, right: innerWidth }) ? "the screen" : null;
    for (let a = el.parentElement; a && !clippedBy; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      if (outside(a.getBoundingClientRect())) clippedBy = name(a);
    }
    const targets = el.querySelectorAll("button").length > 0 ? [...el.querySelectorAll("button")] : [el];
    const covered: string[] = [];
    for (const t of targets) {
      const b = t.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      if (!hit || !(t === hit || t.contains(hit))) covered.push(`${name(t)} under ${hit ? name(hit) : "nothing"}`);
    }
    return { box, clippedBy, covered };
  });
}

/** `target` is whole on screen and nothing covers it. */
export async function expectReachable(target: Locator) {
  const r = await reach(target);
  expect(r.clippedBy, `cut off by ${r.clippedBy} at ${JSON.stringify(r.box)}`).toBeNull();
  expect(r.covered).toEqual([]);
}

/** A box, rounded to the pixel, for comparing a control's place between two states. */
export async function boxOf(target: Locator) {
  const b = await target.boundingBox();
  expect(b, "box").not.toBeNull();
  return { x: Math.round(b!.x), y: Math.round(b!.y), width: Math.round(b!.width), height: Math.round(b!.height) };
}
