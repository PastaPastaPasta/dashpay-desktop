import { expect, test, type Page } from "@playwright/test";
import { fromMore, openPhone } from "./phone";

// The OS asks about notifications once, in context: the first time Receive opens, never at a
// payment and with nothing of the app's own before it. Refused, the Notifications page says so and
// opens the OS settings.

const asked = (page: Page) => page.evaluate(() => (window as { __dwNotifyAsked?: number }).__dwNotifyAsked ?? -1);

async function openReceive(page: Page) {
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-receive").tap();
  await page.getByTestId("receive-qr").waitFor();
}

test("a payment does not raise the OS question; the first Receive does, once", async ({ page }) => {
  await openPhone(page, "fiat-contacts", "light", "&notifications=1");
  await page.evaluate("window.__dwFixture.receivePayment(150000000, undefined, undefined, 'live')");
  await expect(page.locator(".toast")).toBeVisible();
  expect(await asked(page)).toBe(0);
  await openReceive(page);
  await expect.poll(() => asked(page)).toBe(1);
  await expect(page.locator('[role="dialog"], [role="alertdialog"]')).toHaveCount(0);
  await page.getByTestId("compact-back").tap();
  await openReceive(page);
  await page.waitForTimeout(300);
  expect(await asked(page)).toBe(1);
  // Next launch: already asked.
  await page.reload();
  await page.getByTestId("compact-topbar").waitFor();
  await openReceive(page);
  await page.waitForTimeout(300);
  expect(await asked(page)).toBe(0);
});

test("refused: Notifications says they are off and opens the OS settings", async ({ page }) => {
  await openPhone(page, "fiat-contacts", "light", "&notifications=refuse&appSettings=1");
  await openReceive(page);
  await expect.poll(() => asked(page)).toBe(1);
  await page.getByTestId("compact-back").tap();
  await fromMore(page, "notifications");
  const off = page.getByTestId("notifications-off");
  await expect(off).toBeVisible();
  await expect(off).toContainText("Notifications are off");
  await off.getByTestId("notifications-open-settings").tap();
  expect(await page.evaluate(() => (window as { __dwAppSettingsOpened?: number }).__dwAppSettingsOpened)).toBe(1);
});

test("allowed, or not asked yet: no line about them", async ({ page }) => {
  for (const extra of ["&notifications=granted", "&notifications=1"]) {
    await openPhone(page, "fiat-contacts", "light", `${extra}&appSettings=1`);
    await fromMore(page, "notifications");
    await page.getByTestId("page-notifications").waitFor();
    await expect(page.getByTestId("notifications-off")).toHaveCount(0);
  }
});
