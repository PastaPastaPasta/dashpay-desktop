import { expect, test } from "@playwright/test";
import { openActivity, openPhone, settle } from "./phone";

// On a phone, as in the window: the wallet's own moves are named Shield, Unshield, Top Up and Withdraw in
// Activity and its details sheet, never "Internal transfer".

const NAMES: [string, string][] = [
  ["11", "Shield"],
  ["12", "Unshield"],
  ["13", "Top Up"],
  ["14", "Top Up"],
  ["15", "Withdraw"],
  ["16", "Received"],
  ["17", "Unshield"],
  ["18", "Sent to yourself"],
];

for (const theme of ["light", "dark"] as const)
  test(`Activity and every details sheet name each move, never Internal transfer (${theme})`, async ({ page }) => {
    await openPhone(page, "move-names", theme);
    await openActivity(page);
    for (const [n, name] of NAMES) await expect(page.locator(`button.tx-row[data-txid="${n.repeat(32)}"] .tx-row-title`)).toHaveText(name);
    await expect(page.locator("main")).not.toContainText(/internal transfer/i);
    for (const [n, name] of NAMES) {
      await page.locator(`button.tx-row[data-txid="${n.repeat(32)}"]`).tap();
      await settle(page);
      await expect(page.getByTestId("tx-detail-title")).toHaveText(name);
      await expect(page.getByRole("dialog")).not.toContainText(/internal transfer/i);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("tx-detail-title")).toHaveCount(0);
    }
  });
