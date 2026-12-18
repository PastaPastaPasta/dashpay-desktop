import { expect, test, type Page } from "./base";
import { openPhone, settle } from "./phone";

// Home remembers, per network and wallet, which DashPay row its last read showed (nothing, the join
// row, or a card). A wallet last seen with nothing draws no "Looking for your DashPay account…" row
// while its status is read again, so no empty band is left where that row was (#2513).

const hintKey = (page: Page) =>
  page.evaluate(() => {
    const f = window.__dwFixture!;
    return `dashpay.home.card:${f.world.launch.network.dirName}:${f.world.wallets[0].summary.walletId}`;
  });
const hint = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
/** History's place in the column the DashPay row is in: the balance band above it may still grow. */
const historyTop = (page: Page) =>
  page.getByTestId("history-header").evaluate((el) => Math.round(el.getBoundingClientRect().top - el.closest(".page-column")!.getBoundingClientRect().top));

/** Counts every frame from the page's start in which a Looking row or a kept room is in the page. */
async function watchFrames(page: Page) {
  await page.addInitScript(() => {
    const seen = { looking: 0, room: 0 };
    (window as unknown as { __seen: typeof seen }).__seen = seen;
    const tick = () => {
      if (document.querySelector('[data-testid="home-looking-row"]')) seen.looking += 1;
      if (document.querySelector(".home-kept-room")) seen.room += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const seen = (page: Page) => page.evaluate(() => (window as unknown as { __seen: { looking: number; room: number } }).__seen);

/** Opens `scenario` once with nothing held, so its read is kept, and returns the key and History's place. */
async function visit(page: Page, scenario: string) {
  await openPhone(page, scenario);
  await settle(page);
  await expect(page.getByTestId("home-looking-row")).toHaveCount(0);
  return { key: await hintKey(page), top: await historyTop(page) };
}

test("a wallet last seen with nothing draws no Looking row and keeps no room while its status is read, and History holds", async ({ page }) => {
  const first = await visit(page, "dashpay-registered");
  await watchFrames(page);
  await openPhone(page, "dashpay-registered", "light", "&hold=dashpay_status");
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
  const held = await historyTop(page);
  expect(held).toBe(first.top);
  await page.evaluate(() => window.__dwFixture!.release("dashpay_status"));
  await settle(page);
  expect(await historyTop(page)).toBe(held);
  expect(await seen(page)).toEqual({ looking: 0, room: 0 });
  expect(await hint(page, first.key)).toBe("none");
});

test("remembered nothing, then the wallet has a card: the join row arrives as Home's other late rows do, and History moves down by it", async ({ page }) => {
  const registered = await visit(page, "dashpay-registered");
  await watchFrames(page);
  await openPhone(page, "funded", "light", "&hold=dashpay_status");
  expect(await hintKey(page)).toBe(registered.key);
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
  const before = await historyTop(page);
  await page.evaluate(() => window.__dwFixture!.release("dashpay_status"));
  const row = page.getByTestId("home-join-row");
  await expect(row).toBeVisible();
  await settle(page);
  const after = await historyTop(page);
  const rowBottom = await row.evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
  const historyAt = await page.getByTestId("history-header").evaluate((el) => Math.round(el.getBoundingClientRect().top));
  expect(after).toBeGreaterThan(before);
  expect(rowBottom).toBeLessThanOrEqual(historyAt);
  expect((await seen(page)).looking).toBe(0);
  expect(await hint(page, registered.key)).toBe("join");
});

test("remembered a row, then the read finds none: the Looking row goes, no empty band stays, and History moves up once", async ({ page }) => {
  const registered = await visit(page, "dashpay-registered");
  const funded = await visit(page, "funded");
  expect(funded.key).toBe(registered.key);
  await openPhone(page, "dashpay-registered", "light", "&hold=dashpay_status");
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
  await expect(page.getByTestId("home-looking-row")).toBeVisible();
  const before = await historyTop(page);
  await page.evaluate(() => window.__dwFixture!.release("dashpay_status"));
  await expect(page.getByTestId("home-looking-row")).toHaveCount(0);
  await settle(page);
  await expect(page.locator(".home-kept-room")).toHaveCount(0);
  const after = await historyTop(page);
  expect(after).toBeLessThan(before);
  expect(after).toBe(registered.top);
  expect(await hint(page, registered.key)).toBe("none");
});

test("a failed read shows its card and keeps nothing from the failure", async ({ page }) => {
  const first = await visit(page, "dashpay-registered");
  await openPhone(page, "dashpay-registered", "light", "&fail=dashpay_status:notDispatched");
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
  await expect(page.locator('[data-testid="dashpay-card"][data-state="error"]')).toBeVisible();
  expect(await hint(page, first.key)).toBe("none");
  await page.evaluate((k) => localStorage.removeItem(k), first.key);
  await openPhone(page, "dashpay-registered", "light", "&fail=dashpay_status:notDispatched");
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
  expect(await hint(page, first.key)).toBeNull();
});

test("with a row remembered, a card that goes during the visit still leaves History where it was", async ({ page }) => {
  const first = await visit(page, "dashpay-registered");
  await openPhone(page, "dashpay-registered", "light", "&fail=dashpay_status:notDispatched");
  await page.getByTestId("hero-amount").waitFor();
  const error = page.locator('[data-testid="dashpay-card"][data-state="error"]');
  await expect(error).toBeVisible();
  await settle(page);
  const before = await historyTop(page);
  await page.evaluate(() => window.__dwFixture!.fail("dashpay_status", null));
  await error.getByTestId("dashpay-card-action").tap();
  await expect(error).toHaveCount(0);
  await settle(page);
  expect(await historyTop(page)).toBe(before);
  expect(await hint(page, first.key)).toBe("none");
});

test("a startup status that is still looking: remembered nothing draws no Looking row; remembered a card keeps it", async ({ page }) => {
  const first = await visit(page, "dashpay-registered");
  await openPhone(page, "dashpay-starting");
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
  await expect(page.getByTestId("home-looking-row")).toHaveCount(0);
  await expect(page.locator(".home-kept-room")).toHaveCount(0);
  expect(await hint(page, first.key)).toBe("none");
  await page.evaluate((k) => localStorage.setItem(k, "card"), first.key);
  await openPhone(page, "dashpay-starting");
  await page.getByTestId("hero-amount").waitFor();
  await expect(page.getByTestId("home-looking-row")).toBeVisible();
  await settle(page);
  expect(await hint(page, first.key)).toBe("card");
});

test("the hint is the open network's and the open wallet's: another network or another wallet keeps today's Looking row", async ({ page }) => {
  const registered = await visit(page, "dashpay-registered");
  expect(await hint(page, registered.key)).toBe("none");
  await openPhone(page, "funded", "light", "&network=mainnet&hold=dashpay_status");
  await page.getByTestId("hero-amount").waitFor();
  expect(await hintKey(page)).not.toBe(registered.key);
  await expect(page.getByTestId("home-looking-row")).toBeVisible();
  await page.evaluate(() => window.__dwFixture!.release("dashpay_status"));
  await expect(page.getByTestId("home-join-row")).toBeVisible();

  const other = registered.key.replace(/:[^:]+$/, ":another-wallet");
  await page.evaluate(([k, o]) => {
    localStorage.removeItem(k);
    localStorage.setItem(o, "none");
  }, [registered.key, other] as const);
  await openPhone(page, "funded", "light", "&hold=dashpay_status");
  await page.getByTestId("hero-amount").waitFor();
  await expect(page.getByTestId("home-looking-row")).toBeVisible();
  await page.evaluate(() => window.__dwFixture!.release("dashpay_status"));
  await expect(page.getByTestId("home-join-row")).toBeVisible();
});

// B19: offline, a figure that is not final is said as the line above the balance says it.
test("offline, the total and a kept balance say No connection to a screen reader, shown or hidden", async ({ page }) => {
  await openPhone(page, "funded");
  await settle(page);
  await page.evaluate(() => {
    const f = window.__dwFixture!;
    localStorage.setItem(`dw-fixture.home-pools:${f.world.launch.network.dirName}:${f.world.wallets[0].summary.walletId}`, JSON.stringify({ shielded: 125_000_000, platform: 40_000_000 }));
  });
  await openPhone(page, "funded", "light", "&offline=1&hold=shielded_status&hold=platform_addresses");
  await expect(page.getByTestId("hero-sync-line")).toHaveText("No connection");
  const amount = page.getByTestId("hero-amount");
  await expect(amount).toHaveAttribute("data-provisional", "true");
  await expect(amount.locator(":scope > .sr-only")).toHaveText("No connection");
  await expect(amount).not.toContainText("syncing");
  for (const pool of ["shielded", "platform"]) {
    const row = page.getByTestId(`breakdown-${pool}`);
    await expect(row).toHaveAttribute("data-syncing", "true");
    await expect(row).toContainText("No connection");
    await expect(row).not.toContainText("syncing");
  }
  await amount.tap();
  await expect(amount).not.toContainText("syncing");
  await expect(amount).toContainText("No connection");
});
