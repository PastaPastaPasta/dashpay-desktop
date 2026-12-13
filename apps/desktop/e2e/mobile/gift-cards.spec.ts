import { expect, test } from "@playwright/test";
import { fromMore, openGiftOnPhone, openPhone } from "./phone";

// An unpaid CTX order reached the pay step only while the app stayed open; a phone's OS ends a
// backgrounded app often, so the order must still offer Pay after a relaunch.
test("an unpaid CTX order still offers Continue to Pay after a relaunch on a phone", async ({ page }) => {
  await openPhone(page, "funded", "light", "&network=mainnet");
  await fromMore(page, "settings-advanced");
  await page.getByRole("switch", { name: "CTX", exact: true }).check({ timeout: 3000 });
  await page.getByRole("button", { name: "Back" }).tap();
  await fromMore(page, "explore");
  await page.getByTestId("explore-scope-all").tap();
  await openGiftOnPhone(page, "hudson market");
  await page.getByRole("button", { name: "$25" }).tap();
  await page.getByTestId("gift-quote-submit").tap();
  await page.getByTestId("ctx-account-panel").getByLabel("Email", { exact: true }).fill("ctx@example.invalid");
  await page.getByRole("button", { name: "Send login code" }).tap();
  await page.getByLabel("Verification code", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Verify" }).tap();
  await expect(page.getByTestId("ctx-account-panel")).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").tap();
  await expect(page.getByRole("button", { name: "Continue to Pay" })).toBeVisible();

  await page.evaluate(() => window.__dwFixture!.relaunch());
  await page.locator('[data-testid="compact-topbar"]').waitFor();
  await fromMore(page, "explore");
  await page.getByTestId("explore-my-cards").tap();
  await page.getByTestId("gift-order-ctx-order-1").tap();
  await expect(page.getByRole("button", { name: "Continue to Pay" })).toBeVisible();
  await expect(page.getByTestId("ctx-invoice-unverifiable")).toHaveCount(0);
});

// Live CTX asks to be paid through a payment request (BIP70): the order pays exactly the request's
// outputs through the ordinary confirm sheet, once, and CTX is told.
test("a CTX order paid through its payment request on a phone", async ({ page }) => {
  await openPhone(page, "funded", "light", "&network=mainnet");
  await fromMore(page, "settings-advanced");
  await page.getByRole("switch", { name: "CTX", exact: true }).check({ timeout: 3000 });
  await page.getByRole("button", { name: "Back" }).tap();
  await fromMore(page, "explore");
  await page.evaluate(() => (window.__dwFixture!.world.ctxPaymentRequest = "acknowledged"));
  await page.getByTestId("explore-scope-all").tap();
  await openGiftOnPhone(page, "hudson market");
  await page.getByRole("button", { name: "$25" }).tap();
  await page.getByTestId("gift-quote-submit").tap();
  await page.getByTestId("ctx-account-panel").getByLabel("Email", { exact: true }).fill("ctx@example.invalid");
  await page.getByRole("button", { name: "Send login code" }).tap();
  await page.getByLabel("Verification code", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Verify" }).tap();
  await expect(page.getByTestId("ctx-account-panel")).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").tap();
  const checkout = page.getByTestId("ctx-request-checkout");
  await expect(checkout).toContainText("0.12345678");
  await checkout.getByRole("button", { name: "Continue to Pay" }).tap();
  await page.getByTestId("pay-confirm").waitFor();
  const pass = page.getByTestId("pay-confirm-passphrase");
  if (await pass.isVisible()) await pass.fill("demo");
  await page.getByTestId("pay-confirm-send").tap();
  await expect(page.getByTestId("ctx-request-checkout")).toHaveCount(0);
  await expect(page.getByTestId("gift-fulfilling")).toBeVisible();
  expect(await page.evaluate(() => window.__dwFixture!.world.ctxGiftCards!.orders[0].status)).toBe("paid");
});

// A star on a Stores row and on the merchant's purchase is one favorite: it leads the list, stays
// after a relaunch of the screen, and the row keeps its size whichever way the star is.
test("a favorite store leads Stores on a phone, starred from its row or its purchase", async ({ page }) => {
  await openPhone(page, "funded", "light", "&network=mainnet");
  await fromMore(page, "settings-advanced");
  await page.getByRole("switch", { name: "CTX", exact: true }).check({ timeout: 3000 });
  await page.getByRole("button", { name: "Back" }).tap();
  await fromMore(page, "explore");
  await page.getByTestId("explore-scope-all").tap();
  const row = page.locator('[data-testid="explore-merchant-row"][data-gift-key="hudson market"]');
  await expect(row).toBeVisible();
  const before = (await row.boundingBox())!;
  const star = page.getByRole("button", { name: "Favorite Hudson Market" });
  const box = (await star.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await star.tap();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  const pinned = page.getByTestId("explore-pinned");
  await expect(pinned.locator('[data-gift-key="hudson market"]')).toBeVisible();
  const after = (await pinned.locator('[data-gift-key="hudson market"]').boundingBox())!;
  expect([Math.round(after.width), Math.round(after.height)]).toEqual([Math.round(before.width), Math.round(before.height)]);
  await expect(page.getByTestId("gift-purchase-pane")).toHaveCount(0);

  await openGiftOnPhone(page, "hudson market");
  const paneStar = page.getByTestId("gift-purchase-pane").getByRole("button", { name: "Favorite Hudson Market" });
  await expect(paneStar).toHaveAttribute("aria-pressed", "true");
  await paneStar.tap();
  await expect(paneStar).toHaveAttribute("aria-pressed", "false");
  await page.goBack();
  await expect(page.getByTestId("explore-pinned")).toHaveCount(0);
});
