import { expect, test, type Page } from "./base";
import { fromMore, markCoinJoinAsked, openPhone, openShortcutEditor, tab } from "./phone";

// On a phone CoinJoin's starting points are there only for a wallet that asked for it (app/coinJoinAsked.ts);
// every wallet finds it under Settings ▸ Advanced, and a CoinJoin shortcut already placed stays.

async function relaunchWithBar(page: Page, bar: string[]) {
  await page.waitForFunction(() => !!window.__dwFixture?.world);
  await page.evaluate((b) => {
    const world = window.__dwFixture!.world;
    world.settings.ui = { ...world.settings.ui, homeShortcuts: { [world.wallets[0].summary.walletId]: b } };
    (window as unknown as { b?: true }).b = true;
    window.__dwFixture!.relaunch();
  }, bar);
  await page.waitForFunction(() => !(window as unknown as { b?: true }).b && !!document.querySelector('[data-testid="hero"]'));
}

test("a wallet that never asked: no CoinJoin in the shortcut editor; Settings ▸ Advanced opens CoinJoin", async ({ page }) => {
  await openPhone(page);
  await openShortcutEditor(page);
  await expect(page.getByTestId("shortcut-choices").getByTestId("shortcut-choice-receive")).toBeVisible();
  await expect(page.getByTestId("shortcut-choice-coinJoin")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await tab(page, "more");
  await page.getByTestId("more-settings").tap();
  await page.getByTestId("more-settings-advanced").tap();
  const row = page.getByTestId("settings-coinjoin-open");
  await expect(row).toHaveText("CoinJoin");
  await row.tap();
  await expect(page.getByTestId("page-coinJoin")).toBeVisible();
});

test("a CoinJoin shortcut already placed stays on the bar, opens CoinJoin, and stays offered", async ({ page }) => {
  await openPhone(page);
  await relaunchWithBar(page, ["coinJoin", "receive", "send", "scan"]);
  await expect(page.getByTestId("shortcut-coinJoin")).toBeVisible();
  await openShortcutEditor(page);
  await expect(page.getByTestId("shortcut-choice-coinJoin")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("shortcut-coinJoin").tap();
  await expect(page.getByTestId("page-coinJoin")).toBeVisible();
});

test("a wallet that asked: CoinJoin is in the shortcut editor", async ({ page }) => {
  await markCoinJoinAsked(page);
  await openPhone(page);
  await openShortcutEditor(page);
  await expect(page.getByTestId("shortcut-choice-coinJoin")).toBeVisible();
});

test("CoinJoin's page from a wallet that never asked reaches its settings", async ({ page }) => {
  await openPhone(page);
  await fromMore(page, "settings-coinjoin");
  await expect(page.getByTestId("settings-coinjoin")).toBeVisible();
});
