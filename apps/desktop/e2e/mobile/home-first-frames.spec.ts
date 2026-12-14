import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";

// Home's first view, every frame from document start, the frames while the total settles included
// (the splash lifts on Home's first mount, so they are on screen): the action card, once it shows,
// never moves, and neither does the band's foot; no held room shows; a balance the wallet already
// knows (a kept figure, zero included) or does not have gets no slot.

type Frame = { band: number; head: number; card: number; cardShown: boolean; pending: number; room: number };

/** Records every frame of Home's band from document start, on this page and after each load. */
async function recordFrames(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __frames: unknown[] };
    w.__frames = [];
    const round = (n: number) => Math.round(n * 10) / 10;
    const tick = () => {
      const band = document.querySelector<HTMLElement>(".page-overview .hero-band");
      const card = document.querySelector<HTMLElement>('[data-testid="shortcut-card"]');
      const sub = document.querySelector<HTMLElement>('[data-testid="hero-sub"]');
      if (band && sub)
        w.__frames.push({
          band: round(band.getBoundingClientRect().height),
          head: round(sub.getBoundingClientRect().bottom - band.getBoundingClientRect().top),
          card: card ? round(card.getBoundingClientRect().top) : -1,
          cardShown: !!card && getComputedStyle(card).visibility === "visible",
          pending: document.querySelectorAll(".page-overview .breakdown-cell[data-pending]").length,
          room: document.querySelectorAll('[data-testid="hero-room"]').length,
        });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);
const clearFrames = (page: Page) => page.evaluate(() => void ((window as unknown as { __frames: Frame[] }).__frames = []));
const distinct = <T,>(values: T[]) => [...new Set(values)];

/** Home shown, settled, and a moment more of frames. */
async function homeSettled(page: Page) {
  await page.getByTestId("hero-amount").waitFor();
  await expect(page.getByTestId("hero-amount")).not.toHaveAttribute("data-settling");
  await expect(page.getByTestId("shortcut-card")).toBeVisible();
  await settle(page);
  await page.waitForTimeout(600);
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

/** Every frame with the card on screen has the same card and band; no held room ever shows. */
async function expectStill(page: Page, what: string) {
  const all = await frames(page);
  const shown = all.filter((f) => f.cardShown);
  const settled = shown[shown.length - 1];
  console.log(`FRAMES ${what}: ${all.length} frames, ${shown.length} with the card; card y ${distinct(shown.map((f) => f.card)).join("/")}, band ${distinct(shown.map((f) => f.band)).join("/")}, head ${distinct(all.map((f) => f.head)).join("/")}, all-frame card y ${distinct(all.filter((f) => f.card >= 0).map((f) => f.card)).join("/")}; first frame band ${all[0]?.band} card ${all[0]?.card}${all[0]?.cardShown ? "" : " (unseen)"}`);
  expect(shown.length, `${what}: frames with the card on screen`).toBeGreaterThan(0);
  expect(distinct(shown.map((f) => f.card)), `${what}: the action card's top, every frame it shows`).toEqual([settled.card]);
  expect(distinct(shown.map((f) => f.band)), `${what}: the band's height, every frame the card shows`).toEqual([settled.band]);
  expect(all.filter((f) => f.room > 0), `${what}: held room`).toEqual([]);
  // The total and the line under it are one height from the first frame: a balance not read yet is
  // the total's skeleton, never a taller "Balance unavailable".
  expect(distinct(all.map((f) => f.head)), `${what}: the band's head, every frame`).toEqual([settled.head]);
}

type Case = { what: string; open: (page: Page, extra: string) => Promise<void> };
const phoneUrl = (page: Page, scenario: string, extra: string) => openPhone(page, scenario, "light", extra);
/** Opens `scenario` once so the app keeps its figures, then loads Home again (`again`: extra params). */
const kept = (scenario: string, want: "zeros" | "figures", again = "") => async (page: Page, extra: string) => {
  await phoneUrl(page, scenario, extra);
  await homeSettled(page);
  await keptWritten(page, want);
  await phoneUrl(page, scenario, `${extra}${again}`);
};
const CASES: Case[] = [
  { what: "a funded wallet, first launch", open: (p, x) => phoneUrl(p, "funded", x) },
  { what: "a funded wallet with kept figures", open: kept("funded", "figures") },
  { what: "a failed Platform read, no kept figures", open: (p, x) => phoneUrl(p, "funded", `${x}&fail=platform_addresses:none`) },
  { what: "a failed Platform read with kept figures", open: kept("funded", "figures", "&fail=platform_addresses:none") },
  { what: "a restored wallet", open: (p, x) => phoneUrl(p, "restored-waiting-platform", x) },
  { what: "Shielded inactive", open: (p, x) => phoneUrl(p, "shielded-inactive", x) },
  { what: "a Dash-only wallet, first launch", open: (p, x) => phoneUrl(p, "fiat-testnet-dash-only", x) },
  { what: "a Dash-only wallet with kept zeros", open: kept("fiat-testnet-dash-only", "zeros") },
];

for (const scale of ["1", "1.3"])
  for (const c of CASES)
    test(`text ${scale}: ${c.what}: from the first frame, the card and the band's foot never move once seen`, async ({ page }) => {
      await recordFrames(page);
      await c.open(page, `&textScale=${scale}`);
      await homeSettled(page);
      await expectStill(page, `${c.what} at ${scale}`);
    });

test("a Dash-only wallet with kept zeros draws no row and no skeleton at any frame", async ({ page }) => {
  await recordFrames(page);
  await kept("fiat-testnet-dash-only", "zeros")(page, "");
  await homeSettled(page);
  expect((await frames(page)).filter((f) => f.pending > 0)).toEqual([]);
  await expect(page.getByTestId("hero-breakdown")).toHaveCount(0);
});

test("a wallet created here: its first Home holds no room and nothing moves once seen", async ({ page }) => {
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
  expect((await frames(page)).filter((f) => f.pending > 0)).toEqual([]);
  await expectStill(page, "a created wallet");
});
