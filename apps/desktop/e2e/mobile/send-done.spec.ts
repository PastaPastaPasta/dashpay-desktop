import { expect, test, type Page } from "@playwright/test";
import { authorize } from "../helpers";
import { confirmSend, openPhone, tab } from "./phone";

// Done after a payment sent on a phone returns to where Send was opened from, with the payment in its
// history: Home from Home's action card, the page under the money button's sheet, a contact's page. Never
// the emptied form.

const ADDRESS = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";

async function payAddress(page: Page) {
  await page.getByTestId("pay-address").fill(ADDRESS);
  await page.getByTestId("compact-title").tap();
  await amount(page);
}

async function amount(page: Page) {
  await page.getByTestId("pay-amount").tap();
  for (const k of "0.1") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
  await page.getByTestId("pay-continue").tap();
  await confirmSend(page);
  await expect(page.getByTestId("pay-result-sent")).toBeVisible();
  await page.getByTestId("pay-result-close").tap();
  await expect(page.getByTestId("page-pay")).toHaveCount(0);
}

test("from Home's action card, Done returns to Home with the payment in its history", async ({ page }) => {
  await openPhone(page, "funded");
  await page.getByTestId("shortcut-send").tap();
  await payAddress(page);
  await expect(page.getByTestId("hero")).toBeVisible();
  await expect(page.locator("main")).toContainText("-0.10");
});

test("from the money button over Activity, Done returns to Activity", async ({ page }) => {
  await openPhone(page, "funded");
  await tab(page, "activity");
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-send").tap();
  await payAddress(page);
  await expect(page.getByTestId("tab-activity")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("main")).toContainText("-0.10");
});

test("from a contact's page, Done returns to that contact", async ({ page }) => {
  await openPhone(page, "dashpay-registered");
  await tab(page, "contacts");
  await page.getByTestId("contacts-group-contacts").getByTestId("contact-row").first().tap();
  await expect(page.locator("#contact-detail-name")).toHaveText("Bob Builder");
  await page.getByTestId("contact-pay").tap();
  await expect(page.getByTestId("page-pay")).toBeVisible();
  await amount(page);
  await expect(page.locator("#contact-detail-name")).toHaveText("Bob Builder");
});

test("paid from the Platform balance on a contact's page, Done returns to that contact", async ({ page }) => {
  await openPhone(page, "dashpay-registered");
  await tab(page, "contacts");
  await page.getByTestId("contacts-group-contacts").getByTestId("contact-row").first().tap();
  await page.getByTestId("contact-pay").tap();
  await page.getByTestId("pay-from-fold").tap();
  await page.getByTestId("pay-from-platform").tap();
  await page.getByTestId("pay-amount").tap();
  for (const k of "0.1") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
  await page.getByTestId("pay-continue").tap();
  await page.getByTestId("pay-balance-go").tap();
  await authorize(page);
  await expect(page.getByTestId("pay-balance-outcome-title")).toHaveText("Payment sent");
  await page.getByTestId("pay-balance-done").tap();
  await expect(page.getByTestId("page-pay")).toHaveCount(0);
  await expect(page.locator("#contact-detail-name")).toHaveText("Bob Builder");
});
