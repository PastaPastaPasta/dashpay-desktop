import { expect, test } from "@playwright/test";
import { FIXTURE_WALLET_ID } from "../../src/fixture/scenarios";
import { openActivity, openPhone, settle, tab } from "./phone";

// Small fixes from the side-by-side with the official phone wallets (Home's backup card, the top
// bar's bell, the money sheet's Swap, Activity's filter note).

test("A04: Home's backup card asks for the backup file it opens", async ({ page }) => {
  await page.addInitScript((walletId) => localStorage.setItem("dashwallet.backup-reminders", JSON.stringify({ [walletId]: { fundedAt: 1 } })), FIXTURE_WALLET_ID);
  await openPhone(page, "funded");
  const card = page.getByTestId("home-backup-reminder");
  await expect(card).toContainText("Save a backup file and keep it with your recovery phrase.");
  await expect(card).not.toContainText("Write down your recovery phrase");
  await page.getByTestId("home-backup-reminder-open").tap();
  await expect(page.getByTestId("settings-backup")).toBeVisible();
});

test("A13, A34: the bell and the profile button are on Home only, not on Activity or More; Notifications stays reachable", async ({ page }) => {
  await openPhone(page, "dashpay-registered");
  await expect(page.getByTestId("compact-bell")).toBeVisible();
  await expect(page.getByTestId("compact-profile")).toBeVisible();
  await openActivity(page);
  await expect(page.getByTestId("compact-bell")).toHaveCount(0);
  await expect(page.getByTestId("compact-profile")).toHaveCount(0);
  await tab(page, "more");
  await page.getByTestId("page-more").waitFor();
  await expect(page.getByTestId("compact-bell")).toHaveCount(0);
  await expect(page.getByTestId("compact-profile")).toHaveCount(0);
  await page.getByTestId("more-search").fill("Notifications");
  await page.getByTestId("more-results").getByTestId("more-notifications").tap();
  await expect(page.getByTestId("page-notifications")).toBeVisible();
  await tab(page, "home");
  await page.getByTestId("compact-bell").tap();
  await expect(page.getByTestId("page-notifications")).toBeVisible();
});

for (const [network, swap] of [["testnet", false], ["mainnet", true]] as const)
  test(`A30: on ${network} the money sheet ${swap ? "offers" : "does not offer"} Swap, and its tiles fill the row`, async ({ page }) => {
    await openPhone(page, "funded", "light", network === "mainnet" ? "&network=mainnet" : "");
    await page.getByTestId("tab-money").tap();
    const products = page.getByTestId("money-products");
    await products.waitFor();
    await settle(page);
    const ids = await products.locator("button").evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
    expect(ids).toEqual(["money-stores", "money-atms", "money-buy", ...(swap ? ["money-swap"] : [])]);
    // No hole: the tiles share the row's width, the last one ends where the row's content does.
    const row = await products.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return { left: r.left + parseFloat(s.paddingLeft), right: r.right - parseFloat(s.paddingRight) };
    });
    const tiles = await products.locator("li").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right, width: r.width })));
    expect(Math.abs(tiles[0].left - row.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(tiles.at(-1)!.right - row.right)).toBeLessThanOrEqual(1);
    for (const t of tiles) expect(Math.abs(t.width - tiles[0].width)).toBeLessThanOrEqual(0.5);
  });

test("A33: Activity's minimum-amount note is out of the accessibility tree until it says something", async ({ page }) => {
  await openPhone(page);
  await openActivity(page);
  await page.getByTestId("tx-filter-open").tap();
  const field = page.getByTestId("tx-filter-min");
  const note = page.getByTestId("tx-filter-min-note");
  await field.waitFor();
  await expect(field).not.toHaveAttribute("aria-describedby");
  await expect(note).toHaveAttribute("aria-hidden", "true");
  expect(await page.getByTestId("tx-filter-sheet").or(page.locator('[role="dialog"]')).first().ariaSnapshot()).not.toContain("tx-filter-min-note");
  await field.fill("abc");
  await expect(note).not.toHaveAttribute("aria-hidden");
  await expect(field).toHaveAccessibleDescription(/^Not an amount in /);
});
