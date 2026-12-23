import { expect, test, type Page } from "@playwright/test";
import { createUnsignedFromDetails, fixtureUrl, fontsReady, openConfirmDetails, openPaySection, trackPageErrors } from "./helpers";
import { PAYEE } from "./wallet";

// A window's payment review shows the payment alone: how the fee was set, the coins and Create unsigned open from
// Details as their own sheet, which moves nothing under it and changes no key.

const CHANGE = PAYEE.replace("Cd", "Ce");
const SIZES = [{ width: 920, height: 600 }, { width: 1280, height: 820 }] as const;
const PARTS = ["pay-confirm", "pay-confirm-amount", "pay-confirm-total", "pay-confirm-details", "pay-confirm-passphrase", "pay-confirm-cancel", "pay-confirm-send"];

async function form(page: Page, amount = "1.5") {
  const errors = trackPageErrors(page);
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("toolbar").waitFor();
  await page.getByTestId("sidebar-pay").click();
  await page.getByTestId("pay-address").fill(PAYEE);
  await page.getByTestId("pay-amount").fill(amount);
  return errors;
}

async function review(page: Page) {
  await expect(page.getByTestId("pay-continue")).toBeEnabled();
  await page.getByTestId("pay-continue").click();
  await expect(page.getByTestId("pay-confirm-send")).toBeEnabled();
  await fontsReady(page);
}

const places = (page: Page) =>
  page.evaluate((ids) => ids.map((id) => {
    const { x, y, width, height } = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
    return { id, x, y, width, height };
  }), PARTS);

for (const viewport of SIZES)
  test.describe(`${viewport.width} × ${viewport.height}`, () => {
    test.use({ viewport });

    test("Details opens and closes without moving the review, and Send stays in the window", async ({ page }) => {
      const errors = await form(page);
      await review(page);
      const field = page.getByTestId("pay-confirm-passphrase");
      await expect(field).toBeFocused();
      const before = await places(page);
      for (const p of before) expect(p.y + p.height, p.id).toBeLessThanOrEqual(viewport.height);
      for (const id of ["pay-confirm-fee-mode", "pay-confirm-using", "pay-confirm-unsigned"]) await expect(page.getByTestId(id)).toHaveCount(0);

      const details = await openConfirmDetails(page);
      await expect(details.getByTestId("pay-confirm-fee-mode")).toContainText("15 minutes (6 blocks)");
      await expect(details.getByTestId("pay-confirm-using")).toContainText("Any available funds");
      await expect(details.getByTestId("pay-confirm-unsigned")).toBeInViewport({ ratio: 1 });
      expect(await places(page)).toEqual(before);

      await page.keyboard.press("Escape");
      await expect(details).toHaveCount(0);
      await expect(page.getByTestId("pay-confirm-details")).toBeFocused();
      expect(await places(page)).toEqual(before);

      await field.fill("demo");
      await field.press("Enter");
      await expect(page.getByTestId("pay-result-sent")).toBeVisible();
      expect(errors).toEqual([]);
    });

    test("a fee, coins and change chosen by hand stay on the review with its warnings, Send in reach", async ({ page }) => {
      const errors = await form(page);
      await openPaySection(page, "pay-more-options");
      await page.getByTestId("coin-choice-selected").check();
      await page.getByTestId("coin-table").locator("tbody tr").filter({ hasText: "2.50" }).locator("input").check();
      await page.getByTestId("coins-done").click();
      await page.getByTestId("fee-custom").check();
      await page.getByTestId("fee-rate").fill("0.0001");
      await page.getByTestId("change-custom").check();
      await page.getByTestId("change-address").fill(CHANGE);
      await review(page);
      await expect(page.getByTestId("pay-confirm-fee-mode")).toContainText("0.0001");
      await expect(page.getByTestId("pay-confirm-using")).toHaveText(/1 selected coin/);
      await expect(page.getByTestId("pay-confirm-change")).toContainText(CHANGE);
      await expect(page.getByTestId("pay-confirm")).toContainText("the custom change address may not belong to this wallet");
      const details = await openConfirmDetails(page);
      await expect(details.locator(".detail-row")).toHaveCount(0);
      await expect(details.getByTestId("pay-confirm-unsigned")).toBeVisible();
      await page.keyboard.press("Escape");
      await page.getByTestId("pay-confirm-passphrase").fill("demo");
      await page.getByTestId("pay-confirm-send").click();
      await expect(page.getByTestId("pay-result-sent")).toBeVisible();
      expect(errors).toEqual([]);
    });
  });

test("Escape closes Details first, then the review", async ({ page }) => {
  await form(page);
  await review(page);
  const details = await openConfirmDetails(page);
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(page.getByTestId("pay-confirm-details")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pay-confirm")).toHaveCount(0);
});

test("a double click on Details only opens it", async ({ page }) => {
  await form(page);
  await review(page);
  await page.getByTestId("pay-confirm-details").dblclick();
  await expect(page.getByTestId("pay-confirm-details-sheet")).toBeVisible();
  await page.waitForTimeout(700);
  await expect(page.getByTestId("pay-confirm-details-sheet")).toBeVisible();
  expect(await page.evaluate(() => window.__dwFixture!.calls)).not.toContain("draft_create_unsigned");
});

test("a Create unsigned that fails says why on the review, which can still be sent", async ({ page }) => {
  await form(page);
  await review(page);
  await page.evaluate(() => window.__dwFixture!.fail("draft_create_unsigned", "rpc"));
  await createUnsignedFromDetails(page);
  await expect(page.getByTestId("pay-confirm-error")).not.toBeEmpty();
  await page.getByTestId("pay-confirm-passphrase").fill("demo");
  await page.getByTestId("pay-confirm-send").click();
  await expect(page.getByTestId("pay-result-sent")).toBeVisible();
});
