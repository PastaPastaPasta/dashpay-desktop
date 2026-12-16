import { expect, test } from "@playwright/test";
import { FIXTURE_WALLET_ID } from "../../src/fixture/scenarios";
import { openActivity, openPhone, tab } from "./phone";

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
