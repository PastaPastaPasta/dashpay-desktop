import { expect, test } from "@playwright/test";
import { FIXTURE_WALLET_ID } from "../../src/fixture/scenarios";
import { openPhone } from "./phone";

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
