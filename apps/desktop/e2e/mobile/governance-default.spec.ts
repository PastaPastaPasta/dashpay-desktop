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

test("create proposal review: Payments label clears its value at 360 px and text ×1.3", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPhone(page, "governance", "light", "&textScale=1.3");
  await fromMore(page, "masternodes");
  await page.getByTestId("masternodes-tabs-governance").tap();
  await page.getByTestId("proposal-list").waitFor();
  await page.getByTestId("governance-create").tap();
  await page.getByTestId("create-name").fill("test-proposal");
  await page.getByTestId("create-url").fill("https://example.invalid/test");
  await page.getByTestId("create-continue").tap();
  await page.getByTestId("create-count").tap();
  await page.getByTestId("create-count-3").tap();
  await page.getByTestId("create-amount").fill("12.5");
  await page.getByTestId("create-continue").tap();
  const row = page.getByTestId("create-review-payments");
  await expect(row).toBeVisible();
  const label = row.locator("dt");
  await expect(label).toHaveText("Payments");
  const labelRight = await label.evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return text.getBoundingClientRect().right;
  });
  const valueLeft = await row.locator("dd").evaluate((el) => el.getBoundingClientRect().left);
  expect(labelRight).toBeLessThan(valueLeft);
  await expect(page.getByTestId("create-review-total")).toBeInViewport({ ratio: 1 });
});
