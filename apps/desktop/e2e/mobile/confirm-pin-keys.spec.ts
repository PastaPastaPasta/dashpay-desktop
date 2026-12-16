import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// Pay's review on a PIN wallet without biometrics (issue 2436): every key of its pad and its dots are whole,
// on screen and take their taps, nothing drawn over them, on every phone size and text size, in every state
// the pad shows (its first frame, four digits typed, Wrong PIN, the wait after three), and none of them moves
// between those states.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");
// Each size with the insets of the phones that have it: the status bar and the home indicator take their rows.
const SIZES = [
  [360, 640, "&safeTop=24&safeBottom=16"],
  [360, 740, "&safeTop=24&safeBottom=16"],
  [375, 667, "&safeTop=20"],
  [390, 844, "&safeTop=47&safeBottom=34"],
] as const;
const KEYS = [..."1234567890"].map((d) => `pay-confirm-pin-key-${d}`).concat("pay-confirm-pin-delete");

type Box = { x: number; y: number; width: number; height: number };

/** The rows the phone keeps for itself (status bar, home indicator or gesture bar), from a size's insets. */
const safeArea = (insets: string) => ({ top: Number(/safeTop=(\d+)/.exec(insets)?.[1] ?? 0), bottom: Number(/safeBottom=(\d+)/.exec(insets)?.[1] ?? 0) });

/** Each key's and the dots' boxes; whether they lie whole inside the safe area; and whether a tap at their
 * centre and at four inner points (a fifth in from each corner) would reach them, nothing drawn over them. */
const padState = (page: Page, safe: { top: number; bottom: number }) =>
  page.evaluate(
    ([ids, safe]) => {
      const out: Record<string, { box: Box; reached: boolean[]; inView: boolean }> = {};
      const view = { w: window.innerWidth, top: safe.top, bottom: window.innerHeight - safe.bottom };
      for (const id of [...ids, "pay-confirm-pin-dots"]) {
        const el = document.querySelector(`[data-testid="${id}"]`)!;
        const r = el.getBoundingClientRect();
        const at = (fx: number, fy: number) => [r.left + r.width * fx, r.top + r.height * fy] as const;
        const points = [at(0.5, 0.5), at(0.2, 0.2), at(0.8, 0.2), at(0.2, 0.8), at(0.8, 0.8)];
        // The dots take no taps: what is drawn on top at their points must be the dots themselves.
        const reached = points.map(([x, y]) => {
          const top = document.elementsFromPoint(x, y)[0];
          return top !== undefined && (top === el || el.contains(top) || (id.endsWith("-dots") && top.contains(el)));
        });
        out[id] = { box: { x: r.x, y: r.y, width: r.width, height: r.height }, reached, inView: r.top >= view.top - 0.5 && r.left >= 0 && r.bottom <= view.bottom + 0.5 && r.right <= view.w + 0.5 };
      }
      return out;
    },
    [KEYS, safe] as const,
  );

/** Every painted frame from the first one the pad (or the pad's held room) is drawn in, once the sheet has stopped
 * sliding: read at the start of the next frame (what the last one painted), the body's scroll and whether every
 * key lies whole inside what the body shows of it and inside the safe area, and what lies across its top edge. The review may still grow as the
 * form's keypad goes (its body's bottom, and the pad on it, stay where they are). */
const watchPad = (safe: { top: number; bottom: number }) => {
  const w = window as unknown as { __padFrames: { scroll: number; whole: boolean; cut: string[] }[] };
  w.__padFrames = [];
  // A layout no resize observer has seen yet (changed since the last frame, its observers still to run in the
  // coming one) was never painted: a frame is read only while the body has the size they last saw.
  let watched: Element | null = null;
  let seen = "";
  const size = (el: Element) => `${el.clientWidth}x${el.clientHeight}`;
  const sizes = new ResizeObserver(() => {
    if (watched) seen = size(watched);
  });
  const tick = () => {
    const credential = document.querySelector('[data-testid="pay-confirm-credential"]');
    const body = credential?.closest(".sheet-body");
    const sheet = body?.closest(".sheet");
    const keys = credential ? [...credential.querySelectorAll('[data-testid^="pay-confirm-pin-key-"], [data-testid="pay-confirm-pin-delete"]')] : [];
    if (body && body !== watched) {
      watched = body;
      seen = "";
      sizes.disconnect();
      sizes.observe(body);
    }
    if (body && sheet && keys.length > 0 && seen === size(body) && sheet.getAnimations({ subtree: true }).every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)) {
      const b = body.getBoundingClientRect();
      const top = Math.max(b.top, safe.top);
      const bottom = Math.min(b.bottom, window.innerHeight - safe.bottom);
      const whole = keys.every((k) => {
        const r = k.getBoundingClientRect();
        return r.top >= top - 0.5 && r.bottom <= bottom + 0.5;
      });
      // Nothing across the body's top edge: a block of the review, or a row of its facts, is whole or out of view.
      const blocks = [...body.querySelectorAll(".confirm > :not(.detail-list), .confirm .detail-list > .detail-row")].filter((el) => el.getBoundingClientRect().height > 0);
      const cut = blocks.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.top < b.top - 0.5 && r.bottom > b.top + 0.5;
      }).map((el) => el.getAttribute("data-testid") ?? el.className);
      w.__padFrames.push({ scroll: body.scrollTop, whole, cut });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

/** The review's Total: whole between the sheet's header and its body's bottom edge, and nothing drawn over it. */
const totalSeen = (page: Page) =>
  page.evaluate(() => {
    const total = document.querySelector('[data-testid="pay-confirm-total"]')!;
    const body = total.closest(".sheet-body")!;
    const header = body.closest(".sheet")!.querySelector(".sheet-header")!;
    const r = total.getBoundingClientRect();
    const top = Math.max(header.getBoundingClientRect().bottom, body.getBoundingClientRect().top);
    const hit = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)[0];
    return { whole: r.top >= top - 0.5 && r.bottom <= body.getBoundingClientRect().bottom + 0.5, uncovered: hit !== undefined && total.contains(hit), scrolled: body.scrollTop };
  });

async function enter(page: Page, digits: string) {
  for (const d of digits) await page.getByTestId(`pay-confirm-pin-key-${d}`).tap();
}

for (const [width, height, insets] of SIZES)
  for (const scale of ["1", "1.3"])
    test(`on a ${width} × ${height} phone at text size ${scale}, the review's PIN pad is whole and takes every tap, in every state`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(watchPad, safeArea(insets));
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
      // The pad whole in every painted frame once the sheet stopped sliding, the first one included (its scroll is
      // never late); and the payment's Total, which states the figure the header may have scrolled away, whole.
      const frames = await page.evaluate(() => (window as unknown as { __padFrames: { scroll: number; whole: boolean; cut: string[] }[] }).__padFrames);
      expect(frames.length, "frames with the pad").toBeGreaterThan(0);
      expect(frames.filter((f) => !f.whole).length, `frames with a key not whole (scrolls ${frames.map((f) => f.scroll).join(",")})`).toBe(0);
      expect([...new Set(frames.flatMap((f) => f.cut))], `nothing cut at the review's top edge: ${JSON.stringify(frames.map((f) => [f.scroll, f.cut.length]))}`).toEqual([]);
      const total = await totalSeen(page);
      expect(total.whole, `Total whole (scrolled ${total.scrolled})`).toBe(true);
      expect(total.uncovered, "nothing over Total").toBe(true);
      const states: [string, Awaited<ReturnType<typeof padState>>][] = [["first frame", await padState(page, safeArea(insets))]];
      await enter(page, "1234");
      await settle(page);
      states.push(["four digits", await padState(page, safeArea(insets))]);
      await enter(page, "00");
      await expect(page.getByTestId("pay-confirm-pin")).toContainText("Wrong PIN", { timeout: 15_000 });
      await settle(page);
      states.push(["Wrong PIN", await padState(page, safeArea(insets))]);
      await enter(page, "000000");
      await expect(page.getByTestId("pay-confirm-pin")).toContainText("Wrong PIN", { timeout: 15_000 });
      await settle(page);
      await enter(page, "000000");
      await expect(page.getByTestId("pay-confirm-pin")).toContainText(/Try again in|wait/i, { timeout: 15_000 });
      await settle(page);
      states.push(["the wait", await padState(page, safeArea(insets))]);
      const first = states[0][1];
      for (const [name, state] of states)
        for (const [id, s] of Object.entries(state)) {
          expect(s.inView, `${name}: ${id} whole inside the safe area`).toBe(true);
          expect(s.reached, `${name}: ${id} uncovered at its centre and four inner points`).toEqual([true, true, true, true, true]);
          for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(s.box[k] - first[id].box[k]), `${name}: ${id} ${k} as in the first frame`).toBeLessThanOrEqual(0.5);
        }
    });

async function toReview(page: Page, unlock: string) {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPhone(page, "funded", "light", `&unlock=${unlock}&safeTop=24&safeBottom=16&textScale=1.3`, "android");
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-send").tap();
  await page.getByTestId("pay-address").fill("yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
  await page.getByTestId("compact-title").tap();
  await page.getByTestId("pay-amount").tap().catch(() => undefined);
  for (const k of "0.25") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
  await page.getByTestId("pay-fee-line").waitFor();
  await page.getByTestId("pay-continue").tap();
}

// Without its action row the PIN step still has every way out: the sheet's ×, a press on the scrim and system
// back each close the review, back to Send with the amount kept. A review that shows Send keeps its row.
test("at the PIN step the review closes by its ×, the scrim and system back; Send keeps its row", async ({ page }, info) => {
  test.skip(info.project.name !== "android-chromium", "one phone");
  const ways: [string, () => Promise<void>][] = [
    ["×", () => page.locator(".sheet:has([data-testid='pay-confirm-credential']) .sheet-close").tap()],
    ["the scrim", () => page.mouse.click(180, 30)],
    ["system back", async () => void (await page.goBack())],
  ];
  await toReview(page, "pin-nobio");
  for (const [way, close] of ways) {
    await expect(page.getByTestId("pay-confirm-pin-key-1")).toBeEnabled({ timeout: 15_000 });
    await settle(page);
    await expect(page.locator(".confirm .sheet-actions")).toBeHidden();
    await close();
    await expect(page.getByTestId("pay-confirm-credential"), `${way} closes the review`).toHaveCount(0);
    await expect(page.getByTestId("pay-amount")).toHaveValue("0.25");
    await page.getByTestId("pay-continue").tap();
  }
  await toReview(page, "passphrase");
  await expect(page.getByTestId("pay-confirm-passphrase")).toBeVisible({ timeout: 15_000 });
  await settle(page);
  await expect(page.locator(".confirm .sheet-actions")).toBeVisible();
  await expect(page.getByTestId("pay-confirm-send")).toBeInViewport({ ratio: 1 });
});
