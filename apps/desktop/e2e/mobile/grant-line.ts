import type { Locator, Page } from "@playwright/test";

// What a PIN step's line is checked against: the grant the app asked the engine for, and a review
// that changes under the press that asks.

/** Records every grant the app asks the engine for, with what it asks (never the credential). */
export async function recordGrants(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => unknown }; __grantAsks: unknown[] };
    w.__grantAsks = [];
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c.startsWith("authorize")) w.__grantAsks.push({ command: c, args: JSON.parse(JSON.stringify(a, (k, v) => (k === "credential" ? undefined : v))) });
      return invoke(c, a, o);
    };
  });
}
export type Purpose = { kind: string; maxDuffs?: number; maxCredits?: string };
export const grantAsks = (page: Page) => page.evaluate(() => (window as unknown as { __grantAsks: { command: string; args: { purpose?: Purpose; purposes?: Purpose[] } }[] }).__grantAsks);
/** A grant's cap in duffs (credits are a thousandth of a duff). */
export const capOf = (p: Purpose) => (p.maxDuffs ?? 0) + Number(p.maxCredits ?? 0) / 1000;
/** A line's figure in duffs ("Total, up to 1.845 tDASH" → 184_500_000). */
export const lineDuffs = (line: string) => {
  const [whole, frac = ""] = line.match(/(\d[\d,]*(?:\.\d+)?)\s*t?DASH/)![1].replace(/,/g, "").split(".");
  return Number(whole) * 1e8 + Number(frac.padEnd(8, "0").slice(0, 8));
};

/** Changes the pressed sheet's total figure from inside the press that asks, after the press is noted and
 * before its own handler builds the grant: what a quote read landing in that moment would do. */
export const changeAtPress = (target: Locator, figure: string) =>
  target.evaluate((button, figure) => {
    button.addEventListener(
      "click",
      () => {
        const value = button.closest(".sheet")!.querySelector(".review-summary-total .detail-value bdi, .review-summary-total .detail-value .amount-number")!;
        value.firstChild!.nodeValue = figure;
      },
      { once: true },
    );
  }, figure);

