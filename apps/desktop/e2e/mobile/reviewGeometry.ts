import { expect, type Locator } from "@playwright/test";

// The one review layout (audit B-27, B-31), checked the same way wherever money leaves the wallet: one
// marked Total with its label and figure, a centred headline, and a card of rows that each read as their
// label at the start and their value at the end of one line, every label on one start edge and every value
// on one end edge.

export interface ReviewRow {
  label: string;
  /** For a person's row, the label's and the person's centres instead of first-line tops. */
  labelStart: number;
  labelTop: number;
  valueEnd: number;
  valueTop: number;
  /** How far the row's text runs past the card's text end (0: none). */
  overflow: number;
}

export interface ReviewLayout {
  /** The marked Totals (`.review-summary-total`): what the authorisation binds. */
  totals: { label: string; figure: string }[];
  /** Totals shown unmarked (`.review-summary-sum`): an estimate Platform may pass. */
  sums: number;
  hero: { centre: number } | null;
  box: { start: number; end: number; centre: number };
  card: { textStart: number; textEnd: number };
  rows: ReviewRow[];
}

/** The review's parts as laid out, in its writing direction: `start` and `end` are physical x. */
export function reviewLayout(review: Locator): Promise<ReviewLayout> {
  return review.evaluate((root) => {
    const rtl = getComputedStyle(root).direction === "rtl";
    const start = (r: DOMRect) => (rtl ? r.right : r.left);
    const end = (r: DOMRect) => (rtl ? r.left : r.right);
    // The first line's top of what an element draws (its text, or a box such as an avatar).
    const firstTop = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      return rects.length ? Math.min(...rects.map((r) => r.top)) : el.getBoundingClientRect().top;
    };
    // Where what an element draws ends, clipped to its own box (a truncated value draws no further).
    const drawnEnd = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const own = el.getBoundingClientRect();
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      if (!rects.length) return end(own);
      return rtl ? Math.max(own.left, Math.min(...rects.map((r) => r.left))) : Math.min(own.right, Math.max(...rects.map((r) => r.right)));
    };
    const box = root.getBoundingClientRect();
    const hero = root.querySelector(".review-summary-amount, .confirm-amount");
    const card = root.querySelector(".review-summary-rows, [data-testid='pay-confirm-facts']")!;
    const cardBox = card.getBoundingClientRect();
    const pad = getComputedStyle(card);
    const padStart = parseFloat(rtl ? pad.paddingRight : pad.paddingLeft);
    const padEnd = parseFloat(rtl ? pad.paddingLeft : pad.paddingRight);
    const rows = [...card.querySelectorAll(":scope > .detail-row")]
      .filter((row) => (row as HTMLElement).offsetParent !== null)
      .map((row) => {
        const label = row.querySelector(":scope > .detail-label")!;
        const value = row.querySelector(":scope > .detail-value")!;
        // A person's row leads with their avatar: its label sits on the avatar's centre, not its top.
        const person = value.querySelector(".pay-payee");
        const centre = (r: DOMRect) => r.top + r.height / 2;
        return {
          label: label.textContent ?? "",
          labelStart: start(label.getBoundingClientRect()),
          labelTop: person ? centre(label.getBoundingClientRect()) : firstTop(label),
          valueEnd: drawnEnd(value),
          overflow: (() => {
            // Each text as drawn: cut at the nearest box that clips it (an elided value draws no further).
            const far: number[] = [];
            const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              let clip: DOMRect | null = null;
              for (let el = node.parentElement; el && el !== row; el = el.parentElement)
                if (getComputedStyle(el).overflowX !== "visible") {
                  clip = el.getBoundingClientRect();
                  break;
                }
              const range = document.createRange();
              range.selectNodeContents(node);
              for (const r of range.getClientRects()) {
                if (r.width === 0) continue;
                const right = clip ? Math.min(r.right, clip.right) : r.right;
                const left = clip ? Math.max(r.left, clip.left) : r.left;
                far.push(rtl ? cardBox.left + padEnd - left : right - (cardBox.right - padEnd));
              }
            }
            return Math.max(0, ...far);
          })(),
          valueTop: person ? centre(person.getBoundingClientRect()) : firstTop(value),
        };
      });
    const heroBox = hero?.getBoundingClientRect();
    return {
      totals: [...root.querySelectorAll(".review-summary-total")].map((row) => ({
        label: row.querySelector(".detail-label")?.textContent ?? "",
        figure: row.querySelector(".detail-value")?.textContent ?? "",
      })),
      sums: root.querySelectorAll(".review-summary-sum").length,
      hero: heroBox ? { centre: heroBox.left + heroBox.width / 2 } : null,
      box: { start: start(box), end: end(box), centre: box.left + box.width / 2 },
      card: { textStart: rtl ? cardBox.right - padStart : cardBox.left + padStart, textEnd: rtl ? cardBox.left + padEnd : cardBox.right - padEnd },
      rows,
    };
  });
}

/** One review layout: exactly one Total with its label and figure, marked when it is what the authorisation
 * binds (`binds`), else shown unmarked; the headline on the review's centre; every
 * row's label and value on one first line (a person's, on their avatar's centre), labels on the card's text
 * start, values on its text end (±0.5 px; ±2 px for a first line's top, where two typefaces share a
 * baseline). */
export async function expectOneReviewLayout(review: Locator, { binds = true }: { binds?: boolean } = {}): Promise<ReviewLayout> {
  const m = await reviewLayout(review);
  if (binds) {
    expect(m.totals, "one marked Total").toHaveLength(1);
    expect(m.sums, "no unmarked Total beside it").toBe(0);
    expect(m.totals[0].label.trim(), "the Total's label").not.toBe("");
    expect(m.totals[0].figure, "the Total's figure").toMatch(/\d/);
  } else {
    expect(m.totals, "no marked Total: Platform may take more than the cap").toHaveLength(0);
    expect(m.sums, "one Total, unmarked").toBe(1);
  }
  if (m.hero) expect(Math.abs(m.hero.centre - m.box.centre), "the headline on the review's centre").toBeLessThanOrEqual(1);
  expect(m.rows.length, "the card's rows").toBeGreaterThan(1);
  for (const row of m.rows) {
    const at = `"${row.label}"`;
    expect(Math.abs(row.labelStart - m.card.textStart), `${at}: label on the card's start`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(row.valueEnd - m.card.textEnd), `${at}: value on the card's end`).toBeLessThanOrEqual(0.5);
    expect(row.overflow, `${at}: nothing runs past the card`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(row.valueTop - row.labelTop), `${at}: label and value on one first line`).toBeLessThanOrEqual(2);
  }
  return m;
}
