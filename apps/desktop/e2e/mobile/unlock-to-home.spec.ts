import { expect, test, type Page } from "@playwright/test";
import { FIXTURE_PASSPHRASE } from "../../src/fixture/scenarios";
import { leaveAndReturn, openPhone, tab, tapPin } from "./phone";

// An unlock lands on a Home already drawn: the lock screen stays as it was, its dots full and its
// controls off, while the wallet's views mount under it unseen; it goes in one frame once Home shows
// its figures, or after 1.5 s with whatever is drawn by then. A lock meanwhile closes it all as before.

type Frame = { t: number; lock: boolean; inert: boolean; dots: string | null; chrome: boolean; veiled: boolean | null; loading: boolean; figures: boolean; home: boolean; activity: boolean; under: boolean; look: string | null };

/** From the page's start, each animation frame that differs from the one before. */
async function recordFrames(page: Page) {
  await page.addInitScript(() => {
    const frames: unknown[] = [];
    (window as unknown as { __frames: unknown[] }).__frames = frames;
    let last = "";
    const look = () => {
      const lock = document.querySelector('[data-testid="lock-screen"]');
      const chrome = document.querySelector<HTMLElement>(".app-chrome");
      const amount = document.querySelector('[data-testid="hero-amount"]');
      const frame = {
        lock: !!lock,
        inert: !!lock?.closest("[inert]"),
        dots: lock?.querySelector('[data-testid="lock-pin-dots"]')?.getAttribute("data-count") ?? null,
        // Where the lock screen's parts are: the title, the dots, the quick row and the pad.
        look: lock ? ["h1", '[data-testid="lock-pin-dots"]', '[data-testid="lock-quick"]', '[data-testid="lock-pin-keys"]'].map((sel) => { const r = lock.querySelector(sel)?.getBoundingClientRect(); return r ? `${Math.round(r.top)}` : "-"; }).join(",") : null,
        chrome: !!chrome,
        veiled: chrome ? !!chrome.closest("[inert]") && chrome.getAttribute("aria-hidden") === "true" && getComputedStyle(chrome).visibility === "hidden" : null,
        loading: !!document.querySelector('[data-testid="wallets-loading"], [data-testid="page-skeleton"], .hero-skeleton'),
        figures: !!amount && /\d/.test(amount.textContent ?? "") && !amount.querySelector(".hero-skeleton"),
        home: !!document.querySelector('[data-testid="page-home"]'),
        activity: !!document.querySelector('[data-testid="page-activity"]'),
        // A sheet or dialog of the wallet's that could take focus or be read out under the lock screen.
        under: !!lock && ([...document.querySelectorAll('[aria-modal="true"], [role="dialog"]')].some((e) => !e.closest('[data-testid="lock-screen"], [inert], [aria-hidden="true"]')) || !!document.activeElement?.closest(".app-chrome, .sheet-layer, .sheet")),
      };
      const key = JSON.stringify(frame);
      if (key !== last) frames.push({ t: performance.now(), ...frame });
      last = key;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);

/** The frames from the first that shows the lock screen. */
async function sinceLock(page: Page) {
  const all = await frames(page);
  const first = all.findIndex((f) => f.lock);
  expect(first, "a frame with the lock screen").toBeGreaterThanOrEqual(0);
  return all.slice(first);
}

/** No frame after the lock screen shows the wallet's loading states or Home without its figures,
 * and whatever of the wallet is mounted under the lock screen is unseen and unreachable. */
function expectStraightToHome(seen: Frame[], page: "home" | "activity" = "home") {
  for (const f of seen) {
    expect(f.under, `a sheet or focus of the wallet's under the lock screen at ${Math.round(f.t)} ms`).toBe(false);
    if (f.lock) expect(f.chrome ? f.veiled : true, `wallet under the lock screen at ${Math.round(f.t)} ms`).toBe(true);
    else if (f.chrome) {
      expect(f.loading, `a loading state at ${Math.round(f.t)} ms`).toBe(false);
      if (page === "home") expect(f.home && f.figures, `Home without its figures at ${Math.round(f.t)} ms`).toBe(true);
      else expect(f.activity, `Activity at ${Math.round(f.t)} ms`).toBe(true);
    }
  }
  const gone = seen.findIndex((f) => !f.lock);
  expect(gone, "the lock screen went").toBeGreaterThan(0);
  expect(seen.slice(gone).some((f) => f.lock), "the lock screen never comes back").toBe(false);
}

const homeShown = (page: Page) => expect(page.getByTestId("hero-amount")).toHaveText(/\d/, { timeout: 10_000 });

for (const delay of ["0", "150"])
  test(`a PIN unlock (engine ${delay} ms a call) goes from the full dots straight to Home with its figures`, async ({ page }) => {
    await recordFrames(page);
    await openPhone(page, "locked", "light", `&unlock=pin-nobio&prompt=cancel&delay=${delay}`);
    await expect(page.locator(".app-chrome")).toHaveCount(0);
    await tapPin(page, "lock-pin");
    await homeShown(page);
    await expect(page.getByTestId("lock-screen")).toHaveCount(0);
    const seen = await sinceLock(page);
    expectStraightToHome(seen);
    const afterSix = seen.slice(seen.findIndex((f) => f.dots === "6")).filter((f) => f.lock);
    expect(afterSix.map((f) => f.dots), "the dots stay full from the last digit").toEqual(afterSix.map(() => "6"));
    expect(new Set(afterSix.map((f) => f.look)).size, "the lock screen keeps its look until it goes").toBe(1);
  });

for (const [name, extra, act] of [
  ["Face ID on a PIN wallet", "&unlock=pin&prompt=ok", null],
  ["the phone's lock", "&unlock=device&prompt=ok", null],
  ["Face ID on a passphrase wallet", "&unlock=biometric&prompt=ok", null],
  ["a typed passphrase", "&unlock=passphrase&prompt=cancel", "type"],
] as const)
  test(`${name}: the unlock goes straight to Home with its figures`, async ({ page }) => {
    await recordFrames(page);
    await openPhone(page, "locked", "light", `${extra}&delay=100`);
    if (act === "type") {
      await page.getByTestId("lock-field").tap();
      await page.getByTestId("lock-field").fill(FIXTURE_PASSPHRASE);
      await page.getByTestId("lock-submit").tap();
    }
    await homeShown(page);
    await expect(page.getByTestId("lock-screen")).toHaveCount(0);
    expectStraightToHome(await sinceLock(page));
  });

test("back from the background to a locked Activity: the unlock goes straight to Activity, never Loading wallet", async ({ page }) => {
  await recordFrames(page);
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&prompt=cancel&delay=100");
  await page.getByTestId("page-home").waitFor();
  await tab(page, "activity");
  await page.getByTestId("page-activity").waitFor();
  for (let i = 0; i < 40 && !(await page.getByTestId("lock-screen").count()); i++) {
    await page.evaluate(() => window.__dwFixture?.shellCommand({ kind: "lock" }));
    await page.waitForTimeout(250);
  }
  await leaveAndReturn(page);
  await tapPin(page, "lock-pin");
  await expect(page.getByTestId("page-activity")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("lock-screen")).toHaveCount(0);
  expectStraightToHome(await sinceLock(page), "activity");
});

test("the gate opening before the unlock's answer still lands straight on Home, and the late answer brings nothing back", async ({ page }) => {
  await recordFrames(page);
  await openPhone(page, "locked", "light", "&unlock=pin-nobio&prompt=cancel&hold=unlock");
  await tapPin(page, "lock-pin");
  await homeShown(page);
  await expect(page.getByTestId("lock-screen")).toHaveCount(0);
  await page.evaluate(() => window.__dwFixture!.release("unlock"));
  await page.waitForTimeout(800);
  await expect(page.getByTestId("lock-screen")).toHaveCount(0);
  expectStraightToHome(await sinceLock(page));
});

test("a transaction's details open at the lock wait under the lock screen, and open once it has gone", async ({ page }) => {
  await recordFrames(page);
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&prompt=cancel&delay=150");
  await page.getByTestId("page-home").waitFor();
  await tab(page, "activity");
  await page.locator("[data-txid]").first().tap();
  await page.getByTestId("tx-detail-facts").waitFor();
  for (let i = 0; i < 40 && !(await page.getByTestId("lock-screen").count()); i++) {
    await page.evaluate(() => window.__dwFixture?.shellCommand({ kind: "lock" }));
    await page.waitForTimeout(250);
  }
  await leaveAndReturn(page);
  await tapPin(page, "lock-pin");
  await expect(page.getByTestId("tx-detail-facts")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("lock-screen")).toHaveCount(0);
  const seen = await sinceLock(page);
  for (const f of seen) expect(f.under, `under the lock screen at ${Math.round(f.t)} ms`).toBe(false);
});

test("under the lock screen after an unlock, nothing of the wallet is seen, reachable, typed into or read out", async ({ page }) => {
  await openPhone(page, "locked", "light", "&unlock=pin-nobio&prompt=cancel&hold=list_wallets");
  await tapPin(page, "lock-pin");
  await page.locator(".app-chrome").waitFor({ state: "attached" });
  const unlocks = () => page.evaluate(() => window.__dwFixture!.calls.filter((c) => c.startsWith("unlock") || c.includes("pin")).length);
  const before = await unlocks();
  const under = await page.evaluate(() => {
    const chrome = document.querySelector<HTMLElement>(".app-chrome")!;
    const layer = document.querySelector<HTMLElement>(".sheet-layer")!;
    const lock = document.querySelector<HTMLElement>('[data-testid="lock-screen"]')!;
    return {
      chrome: [chrome.hasAttribute("inert"), chrome.getAttribute("aria-hidden"), getComputedStyle(chrome).visibility],
      layer: [layer.hasAttribute("inert"), layer.getAttribute("aria-hidden"), getComputedStyle(layer).visibility],
      lockInert: !!lock.closest("[inert]"),
      dots: lock.querySelector('[data-testid="lock-pin-dots"]')!.getAttribute("data-count"),
    };
  });
  expect(under).toEqual({ chrome: [true, "true", "hidden"], layer: [true, "true", "hidden"], lockInert: true, dots: "6" });
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".app-chrome, .sheet-layer, [data-testid=lock-screen]"))).toBe(false);
  await page.keyboard.type("123");
  await page.getByTestId("lock-pin-key-1").click({ force: true });
  expect(await page.getByTestId("lock-pin-dots").getAttribute("data-count")).toBe("6");
  expect(await unlocks()).toBe(before);
  // The tree as Playwright reads it, inert parts included: still nothing of the wallet.
  const tree = await page.locator("body").ariaSnapshot();
  expect(tree).not.toMatch(/Home|Activity|Loading wallet|32\.04/);
});

test("a lock while the wallet is drawn under the lock screen closes it all, and the lock screen starts over", async ({ page }) => {
  await openPhone(page, "locked", "light", "&unlock=pin-nobio&prompt=cancel&hold=list_wallets");
  await tapPin(page, "lock-pin");
  await page.locator(".app-chrome").waitFor({ state: "attached" });
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "lock" }));
  await expect(page.locator(".app-chrome")).toHaveCount(0);
  await expect(page.getByTestId("lock-screen")).not.toHaveAttribute("inert");
  await expect(page.getByTestId("lock-pin-dots")).toHaveAttribute("data-count", "0");
  await expect(page.getByTestId("lock-pin-key-1")).toBeEnabled();
  await page.evaluate(() => window.__dwFixture!.release("list_wallets"));
  await tapPin(page, "lock-pin");
  await homeShown(page);
  await expect(page.getByTestId("lock-screen")).toHaveCount(0);
});

test("a Home whose figures are late shows as it is after 1.5 s: the lock screen never waits longer", async ({ page }) => {
  await recordFrames(page);
  await openPhone(page, "locked", "light", "&unlock=pin-nobio&prompt=cancel&hold=balance");
  await tapPin(page, "lock-pin");
  await expect(page.getByTestId("lock-screen")).toHaveCount(0, { timeout: 5_000 });
  const seen = await sinceLock(page);
  const covered = seen.find((f) => f.lock && f.inert)!;
  const lifted = seen.find((f) => !f.lock)!;
  expect(lifted.t - covered.t).toBeGreaterThan(1_350);
  expect(lifted.t - covered.t).toBeLessThan(1_900);
  expect(lifted.loading, "today's loading state shows").toBe(true);
  await page.evaluate(() => window.__dwFixture!.release("balance"));
  await homeShown(page);
});

test("a sync that is over within half a second leaves the network chip as it was", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&prompt=cancel");
  await homeShown(page);
  await expect(page.getByTestId("hero-sync")).toHaveCount(0);
  const capsule = page.getByTestId("hero-capsule");
  const box = await capsule.boundingBox();
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __chip: string[] }).__chip = seen;
    const t0 = performance.now();
    const look = () => {
      const pill = document.querySelector('[data-testid="hero-sync"]');
      const cap = document.querySelector('[data-testid="hero-capsule"]')?.getBoundingClientRect();
      seen.push(`${pill ? "pill" : "-"} ${cap ? `${Math.round(cap.width)}x${Math.round(cap.height)}` : "none"}`);
      if (performance.now() - t0 < 1_500) requestAnimationFrame(look);
    };
    look();
    const f = window.__dwFixture!;
    const net = f.world.launch.network.dirName;
    const height = f.world.wallets[0].scanHeight;
    f.world.wallets[0].scanHeight = 1;
    f.emit({ kind: "sync", network: net, status: f.world.sync });
    setTimeout(() => {
      f.world.wallets[0].scanHeight = height;
      f.emit({ kind: "sync", network: net, status: f.world.sync });
    }, 400);
  });
  await page.waitForTimeout(1_700);
  const chip = await page.evaluate(() => (window as unknown as { __chip: string[] }).__chip);
  expect(new Set(chip)).toEqual(new Set([`- ${Math.round(box!.width)}x${Math.round(box!.height)}`]));
});

test("a sync that goes on shows the chip's syncing form after about a second", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&prompt=cancel");
  await homeShown(page);
  const started = await page.evaluate(() => {
    const f = window.__dwFixture!;
    f.world.wallets[0].scanHeight = 1;
    f.emit({ kind: "sync", network: f.world.launch.network.dirName, status: f.world.sync });
    return performance.now();
  });
  await page.getByTestId("hero-sync").waitFor();
  const shown = await page.evaluate(() => performance.now());
  expect(shown - started).toBeGreaterThan(900);
  await expect(page.getByTestId("hero-sync")).toContainText("Syncing");
});

test("a Home that opens while its wallet syncs shows the chip's syncing form only after a second", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __homeAt: number | null; __chipAt: number | null };
    w.__homeAt = null;
    w.__chipAt = null;
    const look = () => {
      if (w.__homeAt === null && document.querySelector('[data-testid="hero"]')) w.__homeAt = performance.now();
      if (w.__chipAt === null && document.querySelector('[data-testid="hero-sync"]')) w.__chipAt = performance.now();
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await openPhone(page, "empty-syncing");
  await expect(page.getByTestId("hero-sync")).toContainText("Syncing");
  const { homeAt, chipAt } = await page.evaluate(() => {
    const w = window as unknown as { __homeAt: number; __chipAt: number };
    return { homeAt: w.__homeAt, chipAt: w.__chipAt };
  });
  expect(chipAt - homeAt).toBeGreaterThan(900);
});

test("before any unlock, the locked phone holds nothing of the wallet", async ({ page }) => {
  await openPhone(page, "locked", "light", "&unlock=pin-nobio&prompt=cancel");
  await page.getByTestId("lock-pin-key-1").waitFor();
  await expect(page.locator(".app-chrome, .sheet-layer")).toHaveCount(0);
  await expect(page.getByTestId("lock-screen")).not.toHaveAttribute("inert");
});
