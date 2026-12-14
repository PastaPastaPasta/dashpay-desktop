import { expect, test } from "@playwright/test";
import { fromMore, openPhone } from "./phone";

// Governance data on a phone: on by default (Masternodes turns it on with no question), and
// Settings ▸ Advanced's switch turns it off for good. A desktop asks (e2e/governance.spec.ts).

test("never turned on: opening Masternodes turns governance data on, with no question and no off notice", async ({ page }) => {
  await openPhone(page, "governance-never-on");
  await fromMore(page, "masternodes");
  await page.getByTestId("masternodes-tabs-governance").tap();
  await expect(page.getByTestId("proposal-list")).toBeVisible();
  await expect(page.getByTestId("governance-disabled")).toHaveCount(0);
  await expect(page.getByTestId("settings-governance-ask")).toHaveCount(0);
});

test("turned off in Settings ▸ Advanced, it stays off when Masternodes opens", async ({ page }) => {
  await openPhone(page, "governance");
  await fromMore(page, "settings-advanced");
  const data = page.getByTestId("settings-governance-data");
  await expect(data).toBeChecked();
  await data.uncheck();
  await expect(data).not.toBeChecked();
  await fromMore(page, "masternodes");
  await page.getByTestId("masternodes-tabs-governance").tap();
  await expect(page.getByTestId("governance-disabled")).toBeVisible();
  await fromMore(page, "settings-advanced");
  await expect(page.getByTestId("settings-governance-data")).not.toBeChecked();
});
