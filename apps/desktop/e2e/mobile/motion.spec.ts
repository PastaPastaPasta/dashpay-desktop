import { expect, test, type Page } from "@playwright/test";
import { fromMore, openActivity, openPhone, settle } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";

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
  const { both, openedAt } = await page.evaluate(async (open) => {
    let seen = false;
    let gone = false;
    let at: number | null = null;
    const watch = new MutationObserver(() => {
      const now = !!document.querySelector(open);
      if (!now) gone = true;
      else if (gone && at === null) at = performance.now();
      if (document.querySelector(".sheet-leaving") && now) seen = true;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    document.querySelector(open)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await new Promise(requestAnimationFrame);
    document.querySelector<HTMLElement>("[data-txid]")!.click();
    await new Promise((r) => setTimeout(r, 400));
    watch.disconnect();
    return { both: seen, openedAt: at };
  }, OPEN);
  await expect(page.locator(OPEN)).toBeVisible();
  expect(both).toBe(false);
  // The closed sheet's copy is gone by the step the new sheet comes in: it gives way then, or ended on its own
  // before a slow open (a copy made and dropped in one step never shows).
  const shown = (await leaving(page)).filter((l) => l.removed! > l.added);
  expect(shown).toHaveLength(1);
  expect(openedAt).not.toBeNull();
  expect(shown[0].removed! - openedAt!).toBeLessThan(20);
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

type Frame = { at: number; nav: string | null; main: string[]; mainTime: number | null; mainLeft: number | null; bar: string[]; bottom: number | null; left: number | null };

/** Records each frame of the page change the next tap starts, until `until` has shown for 600 ms and the
 * page-change mark has been gone for 300 ms (4 s at most). */
function recordFrames(page: Page, until: string) {
  return page.evaluate(
    (until) => {
      const w = window as unknown as { __frames: Frame[] };
      w.__frames = [];
      let seen: number | null = null;
      let navGone: number | null = null;
      const start = performance.now();
      const names = (el: Element | null | undefined) => (el ? el.getAnimations().map((a) => (a as CSSAnimation).animationName) : []);
      const frame = (now: number) => {
        const main = document.querySelector(".app-page > main");
        const bar = main?.querySelector<HTMLElement>(".action-bar");
        const anim = main?.getAnimations()[0];
        const r = bar?.getBoundingClientRect();
        w.__frames.push({ at: now, nav: document.documentElement.dataset.nav ?? null, main: names(main), mainTime: anim ? Number(anim.currentTime) : null, mainLeft: main ? main.getBoundingClientRect().left : null, bar: names(bar), bottom: r ? r.bottom : null, left: r ? r.left : null });
        if (seen === null && document.querySelector(until)) seen = now;
        navGone = document.documentElement.dataset.nav ? null : (navGone ?? now);
        // Until the page is up and the mark has been gone a while (a loaded runner draws few frames).
        if (now - start < 4_000 && (seen === null || now - seen < 600 || navGone === null || now - navGone < 300)) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    until,
  );
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);

test("a page with an action bar slides in with its bar, and the bar keeps its place above the foot", async ({ page }) => {
  await openPhone(page);
  await fromMore(page, "tools");
  // Once there and back first, so the page's code is loaded and the recorded slide is the slide alone.
  await page.getByTestId("more-tools-coinSelection").tap();
  await page.getByTestId("coin-table").waitFor();
  await page.getByTestId("compact-back").tap();
  await page.getByTestId("more-tools-coinSelection").waitFor();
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
  // The page itself moves by degrees, not in one jump, and its bar moves with it.
  const shift = page.viewportSize()!.width * 0.24;
  expect(all.some((f) => f.mainLeft! - last.mainLeft! > 2 && f.mainLeft! - last.mainLeft! < shift - 2)).toBe(true);
  for (const f of all) expect(Math.abs(f.mainLeft! - last.mainLeft! - (f.left! - last.left!))).toBeLessThanOrEqual(2);
  // The bar never leaves its line above the tab bar or the home indicator while it slides.
  for (const f of all) expect(Math.abs(f.bottom! - last.bottom!)).toBeLessThanOrEqual(1);
});

test("Back slides the page under it in to the end, even when drawing that page holds up its first frame", async ({ page }) => {
  await openPhone(page);
  await page.getByTestId("shortcut-receive").tap();
  await settle(page);
  await page.evaluate(() => {
    const w = window as unknown as { __cleared: { at: number | null } | null };
    w.__cleared = null;
    let set = false;
    // The slide as the last drawn frame showed it: read each frame, since reading it once the mark is gone
    // would find it already cancelled.
    let shown: number | null = null;
    const frame = () => {
      const a = document.querySelector(".app-page > main")?.getAnimations()[0];
      shown = a && a.playState === "running" ? Number(a.currentTime) : null;
      if (!w.__cleared) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const watch = new MutationObserver(() => {
      const nav = document.documentElement.dataset.nav;
      if (nav === "pop" && !set) {
        set = true;
        // As on a phone, drawing Home again holds the page up before its first frame.
        const end = performance.now() + 330;
        while (performance.now() < end);
      } else if (!nav && set) {
        watch.disconnect();
        w.__cleared = { at: shown };
      }
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-nav"] });
  });
  await page.getByTestId("compact-back").tap();
  await page.getByTestId("hero").waitFor();
  // The mark that runs the slide goes only once the slide has run, not a fixed time after the tap.
  const cleared = () => page.evaluate(() => (window as unknown as { __cleared: { at: number | null } | null }).__cleared);
  await expect.poll(cleared, { timeout: 5_000 }).not.toBeNull();
  // Not with more than a frame or so of the 220 ms slide still to run.
  const at = (await cleared())!.at;
  expect(at === null || at >= 150, `the mark went with the slide at ${at} ms`).toBe(true);
});

/** Closes the sheet `sheet` holds with its ×, and checks that no copy of it is ever in the document: at
 * no mutation, not on the first frame after the close, not 100 ms later. */
async function closesWithoutCopy(page: Page, sheet: string) {
  await settle(page);
  await page.evaluate(() => {
    const w = window as unknown as { __copies: number };
    w.__copies = 0;
    new MutationObserver(() => {
      w.__copies += document.querySelectorAll(".sheet-leaving").length;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.locator(`.sheet-scrim > [data-testid="${sheet}"] .sheet-close`).first().tap();
  const firstFrame = await page.evaluate(() => new Promise<number>((r) => requestAnimationFrame(() => r(document.querySelectorAll(".sheet-leaving").length))));
  await expect(page.locator(`.sheet-scrim > [data-testid="${sheet}"]`)).toHaveCount(0);
  await page.waitForTimeout(100);
  expect(firstFrame).toBe(0);
  expect(await page.locator(".sheet-leaving").count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __copies: number }).__copies)).toBe(0);
}

test.describe("a sheet that holds a secret closes in one frame, with no copy left behind", () => {
  test("the recovery phrase", async ({ page }) => {
    await openPhone(page, "funded", "light", "&backup=pending");
    await page.getByTestId("home-phrase-backup-action").tap();
    await enterPin(page, "recovery-passphrase-pin", PIN);
    await page.getByTestId("recovery-words").waitFor();
    await closesWithoutCopy(page, "recovery-phrase");
  });

  test("the phrase typed to reset a forgotten PIN", async ({ page }) => {
    await openPhone(page, "funded", "light", "&prompt=cancel&unlock=pin-nobio");
    await fromMore(page, "lock");
    await page.getByTestId("lock-forgot").tap();
    await page.locator('[data-testid="forgot-wallet"], [data-testid="forgot-accept"], [data-testid="forgot-phrase-input"]').first().waitFor();
    if (await page.getByTestId("forgot-wallet").count()) await page.getByTestId("forgot-wallet").first().tap();
    if (await page.getByTestId("forgot-accept").count()) await page.getByTestId("forgot-accept").tap();
    await page.getByTestId("forgot-phrase-input").fill("abandon ability able");
    await closesWithoutCopy(page, "forgot-passphrase");
  });

  test("Change PIN", async ({ page }) => {
    await openPhone(page, "funded", "light", "&unlock=pin-nobio");
    await fromMore(page, "settings-security");
    await page.getByTestId("settings-change-pin").tap();
    await enterPin(page, "settings-pin", PIN.slice(0, 3));
    await closesWithoutCopy(page, "settings-pin-sheet");
  });

  test("the payment's PIN pad", async ({ page }) => {
    await openPhone(page, "fiat", "light", "&unlock=pin-nobio");
    await page.getByTestId("tab-money").tap();
    await page.getByTestId("money-send").tap();
    await page.getByTestId("pay-address").fill("XNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
    await page.getByTestId("pay-amount").fill("0.25");
    await page.getByTestId("pay-fee-line").waitFor();
    await page.getByTestId("pay-continue").tap();
    await page.getByTestId("pay-confirm-pin-keys").waitFor();
    await enterPin(page, "pay-confirm-pin", PIN.slice(0, 2));
    const sheet = await page.locator(".sheet-scrim > .sheet", { has: page.getByTestId("pay-confirm-pin-keys") }).getAttribute("data-testid");
    await closesWithoutCopy(page, sheet!);
  });

  test("a passphrase prompt", async ({ page }) => {
    await openPhone(page, "funded", "light", "&biometrics=1");
    await fromMore(page, "settings-security");
    const toggle = page.getByTestId("settings-biometric-unlock");
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await page.getByTestId("settings-biometric-passphrase-field").fill("not yet");
    await closesWithoutCopy(page, "settings-biometric-sheet");
  });
});
