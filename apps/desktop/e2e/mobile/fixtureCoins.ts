import type { Page } from "@playwright/test";

/** Leaves the wallet one plain confirmed coin of `duffs`: an odd cap for Mix, an odd balance for a caption. */
export async function onePlainCoin(page: Page, duffs: number) {
  await page.evaluate((duffs) => {
    const fixture = window.__dwFixture!;
    const wallet = fixture.world.wallets[0];
    const coin = wallet.coins.find((c) => c.spendable && !c.coinjoinDenominated && c.coinjoinRounds === null)!;
    wallet.coins = [{ ...coin, amount: duffs }];
    const balances = { ...wallet.summary.balances!, confirmed: duffs, unconfirmed: 0, total: duffs, coinjoin: 0 };
    wallet.summary = { ...wallet.summary, balances };
    fixture.emit({ kind: "balances", walletId: wallet.summary.walletId, network: fixture.world.launch.network.dirName, balances });
  }, duffs);
}
