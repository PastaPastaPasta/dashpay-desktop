import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// Pay's review on a PIN wallet without biometrics (issue 2436): every key of its pad and its dots are whole,
// on screen and take their taps, nothing drawn over them, on every phone size and text size, in every state
// the pad shows (its first frame, four digits typed, Wrong PIN, the wait after three), and none of them moves
// between those states.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");
// Each size with the insets of the phones that have it: the status bar and the home indicator take their rows.
const SIZES = [
  [360, 640, "&safeTop=24"],
  [360, 740, "&safeTop=24&safeBottom=16"],
  [375, 667, "&safeTop=20"],
  [390, 844, "&safeTop=47&safeBottom=34"],
] as const;
const KEYS = [..."1234567890"].map((d) => `pay-confirm-pin-key-${d}`).concat("pay-confirm-pin-delete");

type Box = { x: number; y: number; width: number; height: number };

/** Each key's and the dots' boxes, and what a tap at their centre and their lower third would reach. */
const padState = (page: Page) =>
  page.evaluate((ids) => {
    const out: Record<string, { box: Box; reached: boolean[]; inView: boolean }> = {};
    const view = { w: window.innerWidth, h: window.innerHeight };
    for (const id of [...ids, "pay-confirm-pin-dots"]) {
      const el = document.querySelector(`[data-testid="${id}"]`)!;
      const r = el.getBoundingClientRect();
      const points = [r.top + r.height / 2, r.top + (r.height * 5) / 6].map((y) => [r.left + r.width / 2, y] as const);
      // The dots take no taps: what is drawn on top at their centre must be the dots themselves.
      const reached = points.map(([x, y]) => {
        const top = document.elementsFromPoint(x, y)[0];
        return top !== undefined && (top === el || el.contains(top) || (id.endsWith("-dots") && top.contains(el)));
      });
      out[id] = { box: { x: r.x, y: r.y, width: r.width, height: r.height }, reached, inView: r.top >= 0 && r.left >= 0 && r.bottom <= view.h + 0.5 && r.right <= view.w + 0.5 };
    }
    return out;
  }, KEYS);

async function enter(page: Page, digits: string) {
  for (const d of digits) await page.getByTestId(`pay-confirm-pin-key-${d}`).tap();
}

for (const [width, height, insets] of SIZES)
  for (const scale of ["1", "1.3"])
    test(`on a ${width} × ${height} phone at text size ${scale}, the review's PIN pad is whole and takes every tap, in every state`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await openPhone(page, "funded", "light", `&unlock=pin-nobio${insets}&textScale=${scale}`, os(info.project.name));
      await page.getByTestId("tab-money").tap();
      await page.getByTestId("money-send").tap();
      await page.getByTestId("pay-address").fill("yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
      await page.getByTestId("compact-title").tap();
      await page.getByTestId("pay-amount").tap().catch(() => undefined);
      for (const k of "0.25") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      await expect(page.getByTestId("pay-confirm-pin-key-1")).toBeEnabled({ timeout: 15_000 });
      await settle(page);
      const states: [string, Awaited<ReturnType<typeof padState>>][] = [["first frame", await padState(page)]];
      await enter(page, "1234");
      await settle(page);
      states.push(["four digits", await padState(page)]);
      await enter(page, "00");
      await expect(page.getByTestId("pay-confirm-pin")).toContainText("Wrong PIN", { timeout: 15_000 });
      await settle(page);
      states.push(["Wrong PIN", await padState(page)]);
      await enter(page, "000000");
      await expect(page.getByTestId("pay-confirm-pin")).toContainText("Wrong PIN", { timeout: 15_000 });
      await settle(page);
      await enter(page, "000000");
      await expect(page.getByTestId("pay-confirm-pin")).toContainText(/Try again in|wait/i, { timeout: 15_000 });
      await settle(page);
      states.push(["the wait", await padState(page)]);
      const first = states[0][1];
      for (const [name, state] of states)
        for (const [id, s] of Object.entries(state)) {
          expect(s.inView, `${name}: ${id} on screen`).toBe(true);
          expect(s.reached, `${name}: ${id} uncovered at its centre and lower third`).toEqual([true, true]);
          for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(s.box[k] - first[id].box[k]), `${name}: ${id} ${k} as in the first frame`).toBeLessThanOrEqual(0.5);
        }
    });
