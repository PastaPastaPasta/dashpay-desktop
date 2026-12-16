import { expect, test, type Page } from "@playwright/test";
import { fromMore, openPhone, settle, tab } from "./phone";

// What closes in place on a phone (components/sheetExit.ts, `useClosing`): it stays, inert, for its exit,
// then goes; lock and leaving the app take it at once.

const MENU = '[data-testid="toolbar-wallet-menu"]';

type Closing = { inert: boolean; animations: string[]; at: number; gone: number | null };

/** Records how `selector` closes: as it is first marked closing, and when it leaves the page. */
function watchClosing(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const w = window as unknown as { __closing: Closing[] };
    w.__closing = [];
    let seen: { el: Element; entry: Closing } | null = null;
    new MutationObserver(() => {
      const el = document.querySelector(sel);
      if (el?.hasAttribute("data-closing") && seen?.el !== el) {
        seen = { el, entry: { inert: (el as HTMLElement).inert, animations: el.getAnimations().map((a) => (a as CSSAnimation).animationName), at: performance.now(), gone: null } };
        w.__closing.push(seen.entry);
      }
      if (seen && !seen.el.isConnected && seen.entry.gone === null) seen.entry.gone = performance.now();
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-closing"] });
  }, selector);
}

const closings = (page: Page) => page.evaluate(() => (window as unknown as { __closing: Closing[] }).__closing);

/** Puts off the end of whatever closes in place: its exit paused, its own timer never set. */
function holdExit(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __both: boolean; __restore: () => void };
    const timeout = window.setTimeout;
    window.setTimeout = ((f: TimerHandler, ms?: number, ...rest: unknown[]) => (ms === 300 ? 0 : timeout(f, ms, ...rest))) as typeof setTimeout;
    w.__restore = () => void (window.setTimeout = timeout);
    w.__both = false;
    new MutationObserver(() => {
      for (const el of document.querySelectorAll("[data-closing]")) for (const a of el.getAnimations()) a.pause();
      if (document.querySelector("[data-closing]") && document.querySelector('[data-testid="lock-screen"]')) w.__both = true;
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
}

async function openMenu(page: Page) {
  await openPhone(page, "two-wallets");
  await page.getByTestId("toolbar-wallet-picker").tap();
  await page.locator(MENU).waitFor();
  await settle(page);
}

test("the wallet menu slides back down as it closes, takes no tap meanwhile, and focus is back at once", async ({ page }) => {
  await openMenu(page);
  await watchClosing(page, MENU);
  await page.getByTestId("toolbar-wallet-menu-close").tap();
  // Inert from its first closing frame, focus already on the switcher.
  await expect.poll(async () => (await closings(page)).length).toBe(1);
  const [first] = await closings(page);
  expect(first.inert).toBe(true);
  expect(first.animations).toContain("compact-sheet-out");
  await expect(page.getByTestId("toolbar-wallet-picker")).toBeFocused();
  await expect(page.getByTestId("toolbar-wallet-picker")).toHaveAttribute("aria-expanded", "false");
  const hit = await page.evaluate((sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    const at = r ? document.elementFromPoint(r.left + r.width / 2, Math.min(r.bottom, innerHeight) - 30) : null;
    return { menu: !!r, hitMenu: !!at?.closest(".wallet-menu, .wallet-menu-scrim") };
  }, MENU);
  expect(hit.hitMenu).toBe(false);
  await expect(page.locator(MENU)).toHaveCount(0);
  await expect(page.locator(".wallet-menu-scrim")).toHaveCount(0);
  const [done] = await closings(page);
  expect(done.gone).not.toBeNull();
  expect(done.gone! - done.at).toBeLessThan(350);
});

test("the wallet menu tapped away closes in place too", async ({ page }) => {
  await openMenu(page);
  await watchClosing(page, MENU);
  await page.mouse.click(page.viewportSize()!.width / 2, 120);
  await expect.poll(async () => (await closings(page)).length).toBe(1);
  await expect(page.locator(MENU)).toHaveCount(0);
});

test("a wallet menu action that opens a page is one slide: the page pushed, the menu gone at once", async ({ page }) => {
  await openMenu(page);
  await watchClosing(page, MENU);
  await page.getByTestId("toolbar-menu-manage-wallets").tap();
  await expect(page.getByTestId("page-settings")).toBeVisible();
  await expect(page.locator(MENU)).toHaveCount(0);
  expect(await closings(page)).toEqual([]);
});

test("a wallet menu closing as the wallet locks goes with it", async ({ page }) => {
  await openMenu(page);
  await holdExit(page);
  await page.getByTestId("toolbar-wallet-menu-close").tap();
  await expect(page.locator(`${MENU}[data-closing]`)).toHaveCount(1);
  await page.evaluate(() => (window as unknown as { __restore: () => void }).__restore());
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "lock" }));
  await page.getByTestId("lock-screen").waitFor();
  const atLock = await page.evaluate(() => new Promise<number>((r) => requestAnimationFrame(() => r(document.querySelectorAll("[data-closing]").length))));
  expect(atLock).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __both: boolean }).__both)).toBe(false);
});

test("a wallet menu closing as the app goes to the background goes at once", async ({ page }) => {
  await openMenu(page);
  await holdExit(page);
  await page.getByTestId("toolbar-wallet-menu-close").tap();
  await expect(page.locator(`${MENU}[data-closing]`)).toHaveCount(1);
  const left = await page.evaluate(
    () =>
      new Promise<number>((r) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        requestAnimationFrame(() => r(document.querySelectorAll("[data-closing]").length));
      }),
  );
  expect(left).toBe(0);
});

test("with reduced motion the wallet menu goes at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openMenu(page);
  await watchClosing(page, MENU);
  await page.getByTestId("toolbar-wallet-menu-close").tap();
  await expect(page.locator(MENU)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await closings(page)).toEqual([]);
});

const PANE = '[data-testid="contacts-pane"]';

async function openContact(page: Page) {
  await openPhone(page, "dashpay-registered");
  await tab(page, "contacts");
  await page.getByTestId("contacts-group-contacts").getByTestId("contact-row").first().tap();
  await page.locator(".pushed-pane").waitFor();
  await settle(page);
}

test("a contact's page slides out to the end on back, inert, over a list that is live at once", async ({ page }) => {
  await openContact(page);
  await watchClosing(page, PANE);
  await page.getByTestId("compact-back").tap();
  await expect.poll(async () => (await closings(page)).length).toBe(1);
  const [first] = await closings(page);
  expect(first.inert).toBe(true);
  expect(first.animations).toContain("compact-pane-out");
  // The list takes taps under the leaving page, and the top bar is the list's again.
  const under = await page.evaluate((sel) => {
    const row = document.querySelector('[data-testid="contacts-group-contacts"] [data-testid="contact-row"]')!;
    const r = row.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { closing: !!document.querySelector(`${sel}[data-closing]`), listInert: !!row.closest("[inert]"), hitRow: !!hit?.closest('[data-testid="contact-row"]') };
  }, PANE);
  expect(under).toEqual({ closing: true, listInert: false, hitRow: true });
  await expect(page.getByTestId("compact-bell")).toBeVisible();
  await expect(page.locator(PANE)).toHaveCount(0);
  const [done] = await closings(page);
  expect(done.gone! - done.at).toBeLessThan(350);
});

test("Pay on a contact's page is one slide: the page pushed, the contact's page gone at once", async ({ page }) => {
  await openContact(page);
  await watchClosing(page, PANE);
  await page.getByTestId("contact-pay").tap();
  await expect(page.getByTestId("page-pay")).toBeVisible();
  await expect(page.locator(PANE)).toHaveCount(0);
  expect(await closings(page)).toEqual([]);
});

test("a contact's page closing as the wallet locks goes with it", async ({ page }) => {
  await openContact(page);
  await holdExit(page);
  await page.getByTestId("compact-back").tap();
  await expect(page.locator(`${PANE}[data-closing]`)).toHaveCount(1);
  await page.evaluate(() => (window as unknown as { __restore: () => void }).__restore());
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "lock" }));
  await page.getByTestId("lock-screen").waitFor();
  const atLock = await page.evaluate(() => new Promise<number>((r) => requestAnimationFrame(() => r(document.querySelectorAll("[data-closing]").length))));
  expect(atLock).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __both: boolean }).__both)).toBe(false);
});

test("About's licenses slide out on back too", async ({ page }) => {
  await openPhone(page);
  await fromMore(page, "settings-about");
  await page.getByTestId("settings-about-licenses").tap();
  await page.getByTestId("settings-licenses").waitFor();
  await settle(page);
  await watchClosing(page, '[data-testid="settings-licenses"]');
  await page.goBack();
  await expect.poll(async () => (await closings(page)).length).toBe(1);
  expect((await closings(page))[0]).toMatchObject({ inert: true, animations: ["compact-pane-out"] });
  await expect(page.getByTestId("compact-title")).toHaveText("About");
  await expect(page.getByTestId("settings-licenses")).toHaveCount(0);
});
