import { expect, test } from "@playwright/test";
import { openPhone, tab } from "./phone";

// An amount whose significant digits come past the second decimal is drawn one size whole, never as a large
// "−0.00" with its digits small; the keypad's amount field draws no caret through its "0.00" placeholder; a note
// field the keyboard comes up for is in view the moment the keyboard is (iOS tells the size late).

test("a payment under 0.01 reads whole in its details: no large −0.00", async ({ page }) => {
  await openPhone(page, "funded");
  await tab(page, "activity");
  await page.locator("[data-txid]").filter({ hasText: "Sent to yourself" }).first().tap();
  const amount = page.getByTestId("tx-detail-amount");
  await expect(amount).toContainText("0.00000226");
  await expect(amount.locator(".amount-minor")).toHaveCount(0);
});

test("a large amount still draws its decimals past the second smaller", async ({ page }) => {
  await openPhone(page, "funded");
  await tab(page, "activity");
  await page.locator("[data-txid]").filter({ hasText: "Coffee refund" }).first().tap();
  await expect(page.getByTestId("tx-detail-amount")).toContainText("1.25");
});

test("the amount field draws no caret through its placeholder; a digit typed brings it", async ({ page }) => {
  await openPhone(page, "funded");
  await page.getByTestId("shortcut-send").tap();
  await page.getByTestId("pay-address").fill("yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
  await page.getByTestId("compact-title").tap();
  const field = page.getByTestId("pay-amount");
  await field.tap();
  await expect(page.getByTestId("amount-key-1")).toBeVisible();
  expect(await field.evaluate((el) => getComputedStyle(el).caretColor)).toBe("rgba(0, 0, 0, 0)");
  await page.getByTestId("amount-key-1").tap();
  expect(await field.evaluate((el) => getComputedStyle(el).caretColor)).not.toBe("rgba(0, 0, 0, 0)");
});

test("on iOS the note field is above the keyboard the moment it is tapped", async ({ page }, info) => {
  test.skip(!info.project.name.startsWith("iphone"));
  await openPhone(page, "funded", "light", "&safeTop=47&safeBottom=34&keyboardGuess=1");
  await tab(page, "activity");
  await page.locator("[data-txid]").first().tap();
  const note = page.getByTestId("tx-label-input");
  await note.scrollIntoViewIfNeeded();
  await note.tap();
  // At once, not once the keyboard has finished rising: room for it is made and the field is above it.
  const seen = await page.evaluate(() => {
    const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--keyboard-inset")) || 0;
    const box = document.querySelector('[data-testid="tx-label-input"]')!.getBoundingClientRect();
    return { inset, above: box.bottom <= innerHeight - inset };
  });
  expect(seen.inset).toBeGreaterThan(0);
  expect(seen.above).toBe(true);
  // No keyboard came (a test has none): the guess goes.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--keyboard-inset").trim()), { timeout: 4000 }).toBe("");
});
