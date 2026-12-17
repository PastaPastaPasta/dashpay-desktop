import { expect, test, type Page } from "@playwright/test";
import { authorize, fixtureUrl } from "./helpers";
import { LONG_NAME, longBob, longGrace, sheetOverruns } from "./sheetFits";

// In a window, as on a phone: a contact shown by a 63-character username keeps it inside every pay sheet that names it.

async function openPay(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto(fixtureUrl("dashpay-registered", "light"));
  await page.getByTestId("toolbar").waitFor();
  await longBob(page);
  // Contacts reads its list afresh: the contact's page, then its Pay.
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "contacts" }));
  await page.getByTestId("contact-row").filter({ hasText: LONG_NAME.slice(0, 12) }).first().click();
  await page.getByTestId("contact-pay").click();
  await page.getByTestId("pay-from").waitFor();
}

/** Nothing past the sheet; where the sheet names the payee (`named`), the name drawn whole. A window's result for a
 * payment from the Dash wallet names no one. */
async function fits(page: Page, where: string, named = true) {
  await page.evaluate(() => document.fonts.ready);
  expect(await sheetOverruns(page), where).toEqual([]);
  if (named) expect(await page.locator(".sheet").last().innerText(), where).toContain(LONG_NAME);
}

for (const [width, height] of [[920, 600], [1280, 820]] as const) {
  test(`from the Dash wallet in a ${width} × ${height} window: the review and the result keep the name inside`, async ({ page }) => {
    await openPay(page, width, height);
    await page.getByTestId("pay-amount").fill("0.25");
    await page.getByTestId("pay-fee-line").waitFor();
    await page.getByTestId("pay-continue").click();
    await page.getByTestId("pay-confirm-passphrase").waitFor();
    await fits(page, "review");
    await page.getByTestId("pay-confirm-passphrase").fill("demo");
    await page.getByTestId("pay-confirm-send").click();
    await page.getByTestId("pay-result").waitFor();
    await fits(page, "result", false);
  });
  test(`accepting a contact request with the payment in a ${width} × ${height} window: the question keeps the name inside`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(fixtureUrl("dashpay-registered", "light"));
    await page.getByTestId("toolbar").waitFor();
    await longGrace(page);
    await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "pay" }));
    await page.getByTestId("pay-contacts").click();
    await page.getByTestId("pay-picker-row").filter({ hasText: LONG_NAME.slice(0, 12) }).first().click();
    await page.getByTestId("pay-amount").fill("0.02");
    await page.getByTestId("pay-fee-line").waitFor();
    await page.getByTestId("pay-continue").and(page.locator(":enabled")).click();
    await page.getByTestId("pay-confirm-accept").waitFor();
    await fits(page, "accept review");
  });
  for (const end of ["sent", "notSent", "pending"] as const)
    test(`from the Platform balance, ${end}, in a ${width} × ${height} window: the confirm and the result keep the name inside`, async ({ page }) => {
      await openPay(page, width, height);
      await page.getByTestId("pay-from-platform").locator("input").check();
      await page.getByTestId("pay-amount").fill("0.1");
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").click();
      await page.getByTestId("pay-balance-confirm").waitFor();
      await fits(page, "confirm");
      await page.evaluate((e) => (window.__dwFixture!.world.pending.platform!.nextPayout = e), end);
      await authorize(page, page.getByTestId("pay-balance-go"));
      await page.getByTestId("pay-balance-outcome-title").waitFor();
      await fits(page, end);
    });
}
