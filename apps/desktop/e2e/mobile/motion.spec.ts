import { expect, test, type Page } from "@playwright/test";
import { fromMore, openActivity, openPhone, settle } from "./phone";

type Leaving = { inert: boolean; hidden: string | null; named: number; scrimClass: number; added: number; removed: number | null; animations: string[] };

/** Records each leaving copy of a sheet: how it is marked as it comes, and when it goes. */
function watchLeaving(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __leaving: Leaving[] };
    w.__leaving = [];
    const seen = new Map<Node, Leaving>();
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (!(n instanceof HTMLElement) || !n.classList.contains("sheet-leaving")) continue;
          const entry: Leaving = {
            inert: n.inert,
            hidden: n.getAttribute("aria-hidden"),
            named: n.querySelectorAll("[id], [aria-modal], [data-txid], [role=dialog]").length,
            scrimClass: document.querySelectorAll(".sheet-scrim").length,
            added: performance.now(),
            removed: null,
            animations: n.getAnimations({ subtree: true }).map((a) => (a as CSSAnimation).animationName),
          };
          seen.set(n, entry);
          w.__leaving.push(entry);
        }
        for (const n of r.removedNodes) {
          const entry = seen.get(n);
          if (entry) entry.removed = performance.now();
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

const leaving = (page: Page) => page.evaluate(() => (window as unknown as { __leaving: Leaving[] }).__leaving);

/** The open transaction sheet, not a copy of it leaving. */
const OPEN = '.sheet-scrim > [data-testid="tx-detail"]';

/** Opens the first Activity row's sheet from the keyboard, so the row holds focus as it opens. */
async function openRow(page: Page) {
  await openActivity(page);
  const row = page.locator("[data-txid]").first();
  await row.focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("tx-detail-facts").waitFor();
  await settle(page);
}

test("a sheet slides back down as it closes, takes no tap meanwhile, and focus is back at once", async ({ page }) => {
  await openPhone(page);
  await openRow(page);
  await watchLeaving(page);
  await page.keyboard.press("Escape");
  // Gone for taps and assistive tech in the same frame; focus back on the row that opened it.
  await expect(page.locator(OPEN)).toHaveCount(0);
  const at = await page.evaluate(() => {
    const copy = document.querySelector(".sheet-leaving > .sheet");
    const r = copy?.getBoundingClientRect();
    const hit = r ? document.elementFromPoint(r.left + r.width / 2, Math.min(r.bottom, innerHeight) - 20) : null;
    return { copy: !!copy, hitCopy: !!hit?.closest(".sheet-leaving"), focusOnRow: document.activeElement?.closest("[data-txid]") !== null };
  });
  expect(at.hitCopy).toBe(false);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[data-txid]") !== null)).toBe(true);
  await expect.poll(async () => (await leaving(page)).every((l) => l.removed !== null), { timeout: 2_000 }).toBe(true);
  const [copy, ...more] = await leaving(page);
  expect(more).toEqual([]);
  expect(copy).toMatchObject({ inert: true, hidden: "true", named: 0, scrimClass: 0 });
  expect(copy.animations).toEqual(expect.arrayContaining(["compact-scrim-out", "compact-sheet-out"]));
  expect(copy.removed! - copy.added).toBeLessThan(350);
  await expect(page.locator(".sheet-leaving")).toHaveCount(0);
});

test("a sheet opened while another leaves takes its place at once", async ({ page }) => {
  await openPhone(page);
  await openRow(page);
  await watchLeaving(page);
  // Closed and opened again a frame later; whenever the new sheet is in the page, no copy is.
  const both = await page.evaluate(async (open) => {
    let seen = false;
    const watch = new MutationObserver(() => {
      if (document.querySelector(".sheet-leaving") && document.querySelector(open)) seen = true;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    document.querySelector(open)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await new Promise(requestAnimationFrame);
    document.querySelector<HTMLElement>("[data-txid]")!.click();
    await new Promise((r) => setTimeout(r, 400));
    watch.disconnect();
    return seen;
  }, OPEN);
  await expect(page.locator(OPEN)).toBeVisible();
  expect(both).toBe(false);
  // The closed sheet's copy, gone as the new one came (a copy made and dropped in one step never shows).
  const shown = (await leaving(page)).filter((l) => l.removed! > l.added);
  expect(shown).toHaveLength(1);
  expect(shown[0].removed! - shown[0].added).toBeLessThan(150);
  await expect(page.locator(".sheet-leaving")).toHaveCount(0);
});

test("with reduced motion a sheet goes at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPhone(page);
  await openRow(page);
  await watchLeaving(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(OPEN)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await leaving(page)).toEqual([]);
});

type Frame = { at: number; nav: string | null; main: string[]; mainTime: number | null; bar: string[]; bottom: number | null; left: number | null };

/** Records each frame of the page change the next tap starts, until 600 ms after `until` shows. With `stall`,
 * the page's work holds up the frame after the first moved one that long, as a kept page drawn again does on a phone. */
function recordFrames(page: Page, until: string, stall = 0) {
  return page.evaluate(
    ([until, stall]) => {
      const w = window as unknown as { __frames: Frame[] };
      w.__frames = [];
      let stalled = false;
      let seen: number | null = null;
      const names = (el: Element | null | undefined) => (el ? el.getAnimations().map((a) => (a as CSSAnimation).animationName) : []);
      const frame = (now: number) => {
        const main = document.querySelector(".app-page > main");
        const bar = main?.querySelector<HTMLElement>(".action-bar");
        const anim = main?.getAnimations()[0];
        const r = bar?.getBoundingClientRect();
        w.__frames.push({ at: now, nav: document.documentElement.dataset.nav ?? null, main: names(main), mainTime: anim ? Number(anim.currentTime) : null, bar: names(bar), bottom: r ? r.bottom : null, left: r ? r.left : null });
        if (stall && anim && !stalled) {
          stalled = true;
          setTimeout(() => {
            const end = performance.now() + stall;
            while (performance.now() < end);
          });
        }
        if (seen === null && document.querySelector(until)) seen = now;
        if (seen === null || now - seen < 600) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    [until, stall] as const,
  );
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);

test("a page with an action bar slides in with its bar, and the bar keeps its place above the foot", async ({ page }) => {
  await openPhone(page);
  await fromMore(page, "tools");
  await settle(page);
  await recordFrames(page, '[data-testid="coin-table"]');
  await page.getByTestId("more-tools-coinSelection").tap();
  await page.getByTestId("coin-table").waitFor();
  await expect.poll(async () => (await frames(page)).filter((f) => f.bar.length === 0 && f.bottom !== null).length, { timeout: 5_000 }).toBeGreaterThan(10);
  const all = (await frames(page)).filter((f) => f.bottom !== null);
  const last = all.at(-1)!;
  expect(all.some((f) => f.main.includes("compact-push-offset") && f.bar.includes("compact-push-bar"))).toBe(true);
  expect(all.some((f) => f.left! > 10)).toBe(true);
  expect(last.left).toBe(0);
  // The bar never leaves its line above the tab bar or the home indicator while it slides.
  for (const f of all) expect(Math.abs(f.bottom! - last.bottom!)).toBeLessThanOrEqual(1);
});

test("Back slides the page under it in, even when drawing that page holds up the frames after the first", async ({ page }) => {
  await openPhone(page);
  await page.getByTestId("shortcut-receive").tap();
  await settle(page);
  await recordFrames(page, '[data-testid="hero"]', 280);
  await page.getByTestId("compact-back").tap();
  await page.getByTestId("hero").waitFor();
  await expect.poll(async () => (await frames(page)).filter((f) => f.nav === null).length, { timeout: 5_000 }).toBeGreaterThan(3);
  const all = await frames(page);
  const stall = all.findIndex((f, i) => i > 0 && f.at - all[i - 1].at > 200);
  expect(stall).toBeGreaterThan(0);
  // After the stall the slide goes on from near its start (not from past its end), and runs to its end.
  const after = all.slice(stall + 1).filter((f) => f.main.includes("compact-pop") && f.mainTime !== null);
  expect(after.length).toBeGreaterThan(5);
  expect(after[0].mainTime!).toBeLessThan(100);
  expect(after.some((f) => f.mainTime! >= 150)).toBe(true);
});
