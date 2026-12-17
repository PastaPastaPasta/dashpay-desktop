import { expect, test, type Page } from "./base";
import { trackPageErrors } from "../helpers";
import { openActivity, openPhone, tab } from "./phone";

// Activity's filter sheet on a phone offers All, Sent and Received always, and Shielded, CoinJoin and
// Rewards only once the wallet is seen to have them: its Shielded records, its CoinJoin status and
// its loaded rows (history/activityTypes.ts). The list is taken as the sheet opens.

const EVERY = ["all", "sent", "received", "shielded", "mixing", "rewards"];

const sheet = (page: Page) => page.getByTestId("tx-filter-sheet");

async function openSheet(page: Page) {
  await page.getByTestId("tx-filter-open").tap();
  await expect(sheet(page)).toBeVisible();
}

const sheetTypes = (page: Page) =>
  page.getByTestId("tx-filter-type").locator("input").evaluateAll((inputs) => inputs.map((i) => (i as HTMLElement).dataset.testid!.replace("tx-filter-type-", "")));

async function closeSheet(page: Page) {
  await page.getByTestId("tx-filter-done").tap();
  await expect(sheet(page)).toHaveCount(0);
}

/** The first wallet as one with Core payments only, plus what `keep` names, relaunched. */
async function wallet(page: Page, keep: { shielded?: readonly string[]; coinJoinRow?: boolean; rewardRow?: boolean; coins?: boolean } = {}) {
  await page.evaluate((keep) => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    const dropped = new Set([...(keep.coinJoinRow ? [] : ["coinJoin"]), ...(keep.rewardRow ? [] : ["reward"])]);
    w.rows = w.rows.filter((r) => !dropped.has(r.category));
    w.coins = w.coins.map((c, i) => ({ ...c, coinjoinRounds: keep.coins && i === 0 ? 2 : null, coinjoinDenominated: !!keep.coins && i === 0 }));
    delete f.world.coinjoin.mixers[w.summary.walletId];
    const pool = f.world.pending.shielded!;
    pool.activity = pool.activity.filter((a) => (keep.shielded ?? []).includes(a.id));
    f.relaunch();
  }, keep);
  await page.locator('[data-testid="compact-topbar"]').first().waitFor();
}

test("a wallet with every kind of row is offered every type, in order, and Shielded lists every Shielded record alone", async ({ page }) => {
  const errors = trackPageErrors(page);
  await openPhone(page);
  await openActivity(page);
  await openSheet(page);
  expect(await sheetTypes(page)).toEqual(EVERY);
  await expect(sheet(page).getByTestId("tx-filter-type").locator("label")).toHaveText(["All", "Sent", "Received", "Shielded", "CoinJoin", "Rewards"]);

  await page.getByTestId("tx-filter-type-shielded").check();
  await closeSheet(page);
  await expect(page.getByTestId("tx-active-type")).toHaveText("Shielded");
  await expect(page.locator("[data-txid]")).toHaveCount(3);
  await expect(page.locator('[data-txid^="shielded:"]')).toHaveCount(3);
  await expect(page.locator('[data-txid="shielded:sent:sh-2"]')).toContainText("Sent from Shielded");
  await expect(page.locator('[data-txid="shielded:received:sh-3"]')).toContainText("Received in Shielded");
  await expect(page.locator('[data-txid="shielded:shieldFromCore:sh-1"]')).toBeVisible();
  await expect(page.getByTestId("tx-loading-more")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a wallet with Core payments only is offered All, Sent and Received", async ({ page }) => {
  await openPhone(page);
  await wallet(page);
  await openActivity(page);
  await openSheet(page);
  expect(await sheetTypes(page)).toEqual(["all", "sent", "received"]);
});

for (const [name, keep, offered] of [
  ["a Shielded payment out", { shielded: ["sh-2"] }, ["shielded"]],
  ["a Shielded receipt", { shielded: ["sh-3"] }, ["shielded"]],
  ["only a move into Shielded", { shielded: ["sh-1"] }, ["shielded"]],
  ["a CoinJoin row", { coinJoinRow: true }, ["mixing"]],
  ["coins in CoinJoin, with no CoinJoin row", { coins: true }, ["mixing"]],
  ["a reward row", { rewardRow: true }, ["rewards"]],
] as const) {
  test(`a wallet with ${name} is offered its type too`, async ({ page }) => {
    await openPhone(page);
    await wallet(page, keep);
    await openActivity(page);
    await openSheet(page);
    expect(await sheetTypes(page)).toEqual(EVERY.filter((id) => ["all", "sent", "received", ...offered].includes(id)));
  });
}

test("a read not back as the sheet opens adds nothing while it is open; the next opening has the type", async ({ page }) => {
  await openPhone(page, "funded", "light", "&hold=coinjoin_status");
  await wallet(page, { coins: true });
  await openActivity(page);
  await openSheet(page);
  expect(await sheetTypes(page)).toEqual(["all", "sent", "received"]);
  await page.evaluate(() => window.__dwFixture!.release("coinjoin_status"));
  const counts: number[] = [];
  for (let i = 0; i < 30; i++) {
    counts.push(await page.getByTestId("tx-filter-type").locator("input").count());
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  expect(counts.every((n) => n === 3)).toBe(true);
  await closeSheet(page);
  await openSheet(page);
  expect(await sheetTypes(page)).toEqual(["all", "sent", "received", "mixing"]);
});

test("once offered, a type stays for the visit, and a chosen one is never taken away", async ({ page }) => {
  await openPhone(page);
  await wallet(page, { shielded: ["sh-2"] });
  await openActivity(page);
  await openSheet(page);
  await page.getByTestId("tx-filter-type-shielded").check();
  await closeSheet(page);
  await expect(page.locator('[data-txid="shielded:sent:sh-2"]')).toBeVisible();
  await page.evaluate(() => {
    const f = window.__dwFixture!;
    f.world.pending.shielded!.activity = f.world.pending.shielded!.activity.filter((a) => a.id !== "sh-2");
    f.emit({ kind: "platform", network: f.world.launch.network.dirName, walletId: f.world.wallets[0].summary.walletId, change: { domain: "shielded" } } as never);
  });
  await expect(page.locator('[data-txid="shielded:sent:sh-2"]')).toHaveCount(0);
  await expect(page.getByTestId("tx-active-type")).toHaveText("Shielded");
  await openSheet(page);
  expect(await sheetTypes(page)).toEqual(["all", "sent", "received", "shielded"]);
  await expect(page.getByTestId("tx-filter-type-shielded")).toBeChecked();
});

test("another wallet's Activity starts on All with that wallet's types", async ({ page }) => {
  await openPhone(page, "two-wallets");
  await page.evaluate(() => {
    const w = window.__dwFixture!.world.wallets[1];
    w.rows = w.rows.filter((r) => r.category !== "coinJoin" && r.category !== "reward");
    w.coins = w.coins.map((c) => ({ ...c, coinjoinRounds: null, coinjoinDenominated: false }));
  });
  await openActivity(page);
  await openSheet(page);
  expect(await sheetTypes(page)).toContain("mixing");
  await page.getByTestId("tx-filter-type-mixing").check();
  await closeSheet(page);
  await expect(page.getByTestId("tx-active-type")).toHaveText("CoinJoin");
  await tab(page, "home");
  await page.getByTestId("toolbar-wallet-picker").tap();
  await page.getByTestId(`toolbar-wallet-option-${"b2".repeat(4)}`).tap();
  await tab(page, "activity");
  await expect(page.getByTestId("tx-empty")).toBeVisible();
  await expect(page.getByTestId("tx-active-type")).toHaveCount(0);
  await openSheet(page);
  expect(await sheetTypes(page)).toEqual(["all", "sent", "received"]);
  await expect(page.getByTestId("tx-filter-type-all")).toBeChecked();
});

test("Shielded with every record outside the date or minimum amount shows the filtered empty state", async ({ page }) => {
  await openPhone(page);
  await openActivity(page);
  await openSheet(page);
  await page.getByTestId("tx-filter-type-shielded").check();
  await closeSheet(page);
  await expect(page.locator('[data-txid^="shielded:"]')).toHaveCount(3);

  await openSheet(page);
  await page.getByTestId("tx-filter-min").fill("1000");
  await closeSheet(page);
  await expect(page.locator("[data-txid]")).toHaveCount(0);
  await expect(page.getByTestId("tx-empty")).toContainText("Nothing matches these filters");
  await page.getByTestId("tx-active-min").tap();
  await expect(page.locator('[data-txid^="shielded:"]')).toHaveCount(3);

  await openSheet(page);
  await page.getByTestId("tx-filter-date-today").check();
  await closeSheet(page);
  await expect(page.locator("[data-txid]")).toHaveCount(0);
  await expect(page.getByTestId("tx-empty")).toContainText("Nothing matches these filters");
});
