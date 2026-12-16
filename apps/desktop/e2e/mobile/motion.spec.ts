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
            named: n.querySelectorAll("[id], [data-testid], [role], [aria-modal]").length,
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
  // Gone for tests, taps and assistive tech in the same frame; focus back on the row that opened it.
  await expect(page.getByTestId("tx-detail")).toHaveCount(0);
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
  const both = await page.evaluate(async () => {
    let seen = false;
    const watch = new MutationObserver(() => {
      if (document.querySelector(".sheet-leaving") && document.querySelector('[data-testid="tx-detail"]')) seen = true;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    document.querySelector('[data-testid="tx-detail"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await new Promise(requestAnimationFrame);
    document.querySelector<HTMLElement>("[data-txid]")!.click();
    await new Promise((r) => setTimeout(r, 400));
    watch.disconnect();
    return seen;
  });
  await expect(page.getByTestId("tx-detail")).toBeVisible();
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
  await expect(page.getByTestId("tx-detail")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await leaving(page)).toEqual([]);
});

test("a page with an action bar slides in with its bar, and the bar keeps its place above the foot", async ({ page }) => {
  await openPhone(page);
  await fromMore(page, "tools");
  await page.evaluate(() => {
    const w = window as unknown as { __frames: { bottom: number; left: number; main: string[]; bar: string[] }[] };
    w.__frames = [];
    const end = performance.now() + 1_500;
    const frame = () => {
      const bar = document.querySelector<HTMLElement>(".app-page > main .action-bar");
      const main = bar?.closest("main");
      if (bar && main) {
        const r = bar.getBoundingClientRect();
        const names = (el: Element) => el.getAnimations().map((a) => (a as CSSAnimation).animationName);
        w.__frames.push({ bottom: r.bottom, left: r.left, main: names(main), bar: names(bar) });
      }
      if (performance.now() < end) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await page.getByTestId("more-tools-coinSelection").tap();
  await page.getByTestId("coin-table").waitFor();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __frames: unknown[] }).__frames.length), { timeout: 3_000 }).toBeGreaterThan(20);
  await page.waitForTimeout(1_600);
  const frames = await page.evaluate(() => (window as unknown as { __frames: { bottom: number; left: number; main: string[]; bar: string[] }[] }).__frames);
  const last = frames.at(-1)!;
  expect(frames.some((f) => f.main.includes("compact-push-offset") && f.bar.includes("compact-push-bar"))).toBe(true);
  expect(frames.some((f) => f.left > 10)).toBe(true);
  expect(last.left).toBe(0);
  // The bar never leaves its line above the tab bar or the home indicator while it slides.
  for (const f of frames) expect(Math.abs(f.bottom - last.bottom)).toBeLessThanOrEqual(1);
});
