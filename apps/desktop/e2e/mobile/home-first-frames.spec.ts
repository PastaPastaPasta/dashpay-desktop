import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";

// Home's first view, frame by frame from its first paint: what this install already knows (a kept
// figure, zero included; a balance the wallet does not have) is decided before any slot is held, so
// a wallet with one balance never draws a row or a skeleton, and nothing under the band moves.

type Frame = { band: number; card: number; ids: string[]; pending: number; room: number; settling: boolean; figure: boolean };

/** Records every frame of Home's band from its first paint, on this page and after each reload. */
async function recordFrames(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __frames: unknown[] };
    w.__frames = [];
    const round = (n: number | undefined) => Math.round((n ?? -1) * 10) / 10;
    const tick = () => {
      const band = document.querySelector(".page-overview .hero-band");
      if (band && document.querySelector('[data-testid="hero-amount"]'))
        w.__frames.push({
          band: round(band.getBoundingClientRect().height),
          card: round(document.querySelector('[data-testid="shortcut-card"]')?.getBoundingClientRect().top),
          ids: [...document.querySelectorAll<HTMLElement>('[data-testid="hero-breakdown"] .breakdown-cell')].map((c) => c.dataset.testid ?? ""),
          pending: document.querySelectorAll(".page-overview .breakdown-cell[data-pending]").length,
          room: document.querySelectorAll('[data-testid="hero-room"]').length,
          settling: !!document.querySelector('[data-testid="hero-amount"][data-settling]'),
          figure: !document.querySelector('[data-testid="hero-amount"].hero-unknown'),
        });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);
const clearFrames = (page: Page) => page.evaluate(() => void ((window as unknown as { __frames: Frame[] }).__frames = []));

/** Home shown, settled, and a second more of frames. */
async function homeSettled(page: Page) {
  await page.getByTestId("hero-amount").waitFor();
  await expect(page.getByTestId("hero-amount")).not.toHaveAttribute("data-settling");
  await settle(page);
  await page.waitForTimeout(1_000);
}

/** The kept figures the app wrote on its first view: both zero, or both figures. */
async function keptWritten(page: Page, want: "zeros" | "figures") {
  await page.waitForFunction((want) => {
    const f = window.__dwFixture!;
    const kept = JSON.parse(localStorage.getItem(`dw-fixture.home-pools:${f.world.launch.network.dirName}:${f.world.wallets[0].summary.walletId}`) ?? "null");
    if (kept === null) return false;
    return want === "zeros" ? kept.shielded === 0 && kept.platform === 0 : typeof kept.shielded === "number" && typeof kept.platform === "number";
  }, want);
}

const distinct = <T,>(values: T[]) => [...new Set(values)];
/** A frame whose total shows its figure: Home's balance has been read and has settled. (Before the
 * Dash balance is first read the band says "Balance unavailable", a taller line; that is not a slot.) */
const shown = (f: Frame) => f.figure && !f.settling;

for (const scale of ["1", "1.3"]) {
  test(`text ${scale}: a Dash-only wallet relaunched with kept zeros draws no row and no skeleton at any frame, and nothing moves`, async ({ page }) => {
    await recordFrames(page);
    await openPhone(page, "fiat-testnet-dash-only", "light", `&textScale=${scale}`);
    await homeSettled(page);
    await keptWritten(page, "zeros");
    await page.evaluate(() => window.__dwFixture!.relaunch());
    await homeSettled(page);
    const all = await frames(page);
    expect(all.length).toBeGreaterThan(10);
    expect(all.filter((f) => f.ids.length > 0 || f.pending > 0 || f.room > 0)).toEqual([]);
    expect(distinct(all.filter(shown).map((f) => f.band)), "the band once the total shows").toHaveLength(1);
    expect(distinct(all.filter(shown).map((f) => f.card)), "the action card once the total shows").toHaveLength(1);
  });

  test(`text ${scale}: a funded wallet relaunched shows its rows with no skeleton at any frame`, async ({ page }) => {
    await recordFrames(page);
    await openPhone(page, "funded", "light", `&textScale=${scale}`);
    await homeSettled(page);
    await keptWritten(page, "figures");
    await page.evaluate(() => window.__dwFixture!.relaunch());
    await homeSettled(page);
    const all = await frames(page);
    expect(all.filter((f) => f.pending > 0 || f.room > 0)).toEqual([]);
    const rows = all.filter((f) => f.ids.length > 0);
    expect(distinct(rows.map((f) => f.ids.join(",")))).toEqual(["breakdown-core,breakdown-shielded,breakdown-platform"]);
    // The rows come with the total, never after it: every frame with a figure for the total has them.
    expect(all.filter((f) => shown(f) && f.ids.length === 0)).toEqual([]);
    expect(distinct(all.filter(shown).map((f) => f.card))).toHaveLength(1);
  });

  for (const scenario of ["pools-absent", "transfer-none", "wallet-behind-at-tip-empty", "shielded-inactive"])
    test(`text ${scale}: ${scenario}: no skeleton for a balance the wallet does not have, at any frame, and nothing moves`, async ({ page }) => {
      await recordFrames(page);
      await openPhone(page, scenario, "light", `&textScale=${scale}`);
      await homeSettled(page);
      const all = await frames(page);
      expect(all.filter((f) => f.pending > 0 || f.room > 0)).toEqual([]);
      expect(distinct(all.filter(shown).map((f) => f.card)), "the action card once the total shows").toHaveLength(1);
      expect(distinct(all.filter(shown).map((f) => f.band)), "the band once the total shows").toHaveLength(1);
    });
}

test("a wallet created here: its first Home draws no skeleton and holds no room at any frame, and nothing moves", async ({ page }) => {
  test.setTimeout(120_000);
  await recordFrames(page);
  await openPhone(page, "no-wallet");
  await page.getByTestId("onboarding-create").tap();
  await enterPin(page, "onboarding-pin", PIN);
  await enterPin(page, "onboarding-pin", PIN);
  await page.getByTestId("onboarding-biometric-no").tap();
  await clearFrames(page);
  await page.getByTestId("onboarding-backup-later").tap();
  await expect(page.getByTestId("onboarding")).toHaveCount(0, { timeout: 15_000 });
  await homeSettled(page);
  const all = await frames(page);
  expect(all.length).toBeGreaterThan(10);
  expect(all.filter((f) => f.pending > 0 || f.room > 0)).toEqual([]);
  expect(distinct(all.filter(shown).map((f) => f.card))).toHaveLength(1);
});
