import { expect, type Page } from "@playwright/test";
import { fixtureUrl, type Theme } from "./helpers";

// A gift card bought by a wallet whose Dash wallet can't pay for it and whose Shielded balance can.

export const giftRow = (page: Page, key: string) => page.locator(`[data-testid="explore-merchant-row"][data-gift-key="${key}"]`);

export async function toStores(page: Page) {
  await page.getByTestId("sidebar-explore").click();
  await page.getByTestId("explore-scope-all").click();
}

export async function openGift(page: Page, key: string) {
  await giftRow(page, key).click();
  const buy = page.getByTestId("explore-detail-pane").getByTestId("explore-buy-gift-card");
  const pane = page.getByTestId("gift-purchase-pane");
  await expect(pane.or(buy)).toBeVisible();
  if (!(await pane.isVisible())) await buy.click();
  await expect(pane).toBeVisible();
}

/** The Dash wallet holds `duffs` it can spend (none: nothing at all); the Shielded balance stays. */
export async function dashWalletHolds(page: Page, duffs: number) {
  await page.evaluate((duffs) => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    w.coins = w.coins.map((c, i) => (i === 0 && duffs > 0 ? { ...c, amount: duffs, spendable: true, reserved: false, userLocked: false } : { ...c, spendable: false }));
    f.emit({ kind: "balances", network: f.world.launch.network.dirName, walletId: w.summary.walletId, balances: null });
  }, duffs);
}

/** What the move brought reaches the Dash wallet as the engine holds it: the wallet's own coin, in no
 * block yet, which a payment spends at once (the fixture's move adds to the pending balance alone). */
export async function reaches(page: Page, duffs: number) {
  await page.evaluate((duffs) => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    const txid = "5d".repeat(32);
    const unconfirmed = w.rows.find((r) => r.status.kind === "unconfirmed")!;
    w.coins = [
      ...w.coins,
      { ...w.coins[0], outpoint: { txid, vout: 0 }, amount: duffs, confirmations: 0, blockHeight: null, instantLocked: false, chainLocked: false, isChange: false, spendable: false, reserved: false, userLocked: false },
    ];
    w.rows.unshift({ ...unconfirmed, txid, txType: "platformTransfer", category: "platform", amount: duffs, label: null });
    for (const p of f.world.pending.shielded!.purchases ?? []) p.arrived = true;
    f.emit({ kind: "balances", network: f.world.launch.network.dirName, walletId: w.summary.walletId, balances: null });
  }, duffs);
}

/** Testnet with CardsRelay on and an unpaid $25 order at its checkout, the Dash wallet holding `duffs`. */
export async function cardsrelayOrder(page: Page, theme: Theme, duffs: number) {
  await page.goto(fixtureUrl("funded", theme, "&network=testnet"));
  await expect(page.getByTestId("sidebar-home")).toBeVisible();
  await page.getByTestId("sidebar-settings").click();
  await page.getByRole("checkbox", { name: "CardsRelay", exact: true }).check({ timeout: 3000 });
  await toStores(page);
  await expect(giftRow(page, "fixture barcode")).toBeVisible();
  await dashWalletHolds(page, duffs);
  await openGift(page, "fixture barcode");
  await page.getByTestId("gift-amount-2500").click();
  await expect(page.getByTestId("gift-insufficient")).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").click();
  const panel = page.getByTestId("cardsrelay-account-panel");
  await panel.getByLabel("Email", { exact: true }).fill("buyer@example.invalid");
  await page.getByRole("button", { name: "Send login code" }).click();
  await page.getByLabel("Verification code", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(panel).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").click();
  await expect(page.getByTestId("gift-order-pane")).toBeVisible();
}
