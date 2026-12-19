import { expect, test, type Page } from "./base";
import { fromMore, openGiftOnPhone, openPhone } from "./phone";

// An unpaid CTX order reached the pay step only while the app stayed open; a phone's OS ends a
// backgrounded app often, so the order must still offer Pay after a relaunch.
test("an unpaid CTX order still offers Continue to Pay after a relaunch on a phone", async ({ page }) => {
  await openPhone(page, "funded", "light", "&network=mainnet");
  await fromMore(page, "settings-advanced");
  await page.getByRole("switch", { name: "CTX", exact: true }).check({ timeout: 3000 });
  await page.getByRole("button", { name: "Back" }).tap();
  await fromMore(page, "explore-spend");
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
  await fromMore(page, "explore-spend");
  await page.getByTestId("explore-my-cards").tap();
  await page.getByTestId("gift-order-ctx-order-1").tap();
  await expect(page.getByRole("button", { name: "Continue to Pay" })).toBeVisible();
  await expect(page.getByTestId("ctx-invoice-unverifiable")).toHaveCount(0);
});

/** Orders $25 at Hudson Market from CTX on a phone, CTX asking to be paid through a payment request
 * and answering the payment with `ack`; through Send on the confirm sheet. */
async function payCtxRequestOnPhone(page: Page, ack: "acknowledged" | "notYetAcknowledged") {
  await openPhone(page, "funded", "light", "&network=mainnet");
  await fromMore(page, "settings-advanced");
  await page.getByRole("switch", { name: "CTX", exact: true }).check({ timeout: 3000 });
  await page.getByRole("button", { name: "Back" }).tap();
  await fromMore(page, "explore-spend");
  await page.evaluate((a) => (window.__dwFixture!.world.ctxPaymentRequest = a), ack);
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
  await expect(page.getByTestId("pay-confirm-request-name")).toHaveText("CTX");
  await expect(page.getByTestId("pay-confirm-request-unverified")).toHaveCount(0);
  const pass = page.getByTestId("pay-confirm-passphrase");
  if (await pass.isVisible()) await pass.fill("demo");
  await page.getByTestId("pay-confirm-send").tap();
}

// Live CTX asks to be paid through a payment request (BIP70): the order pays exactly the request's
// outputs through the ordinary confirm sheet, once, and CTX is told.
test("a CTX order paid through its payment request on a phone", async ({ page }) => {
  await payCtxRequestOnPhone(page, "acknowledged");
  await expect(page.getByTestId("ctx-request-checkout")).toHaveCount(0);
  await expect(page.getByTestId("gift-fulfilling")).toBeVisible();
  expect(await page.evaluate(() => window.__dwFixture!.world.ctxGiftCards!.orders[0].status)).toBe("paid");
});

// CTX has not acknowledged the payment yet: the order reads as sent, never as unpaid or payable.
test("a CTX request payment CTX has not acknowledged yet reads as sent on a phone", async ({ page }) => {
  await page.clock.install();
  await payCtxRequestOnPhone(page, "notYetAcknowledged");
  await page.clock.runFor(31_000);
  const pane = page.getByTestId("gift-order-pane");
  await expect(pane).toContainText("Your payment may have been sent and could still reach CTX.");
  await expect(pane).toContainText("ctx-order-1");
  await expect(pane).toContainText("Payment submitted");
  await expect(pane).not.toContainText("Awaiting payment");
  await expect(page.getByRole("button", { name: "Continue to Pay" })).toHaveCount(0);
  await expect(page.getByTestId("ctx-invoice-unverifiable")).toHaveCount(0);
});

// The retry tells CTX of a sent order when My gift cards is read: it moves on, never reading as unpaid.
test("a sent CTX order CTX was not told of yet moves on from My gift cards on a phone", async ({ page }) => {
  await page.clock.install();
  await payCtxRequestOnPhone(page, "notYetAcknowledged");
  await page.clock.runFor(31_000);
  await expect(page.getByTestId("gift-order-pane")).toContainText("Payment submitted");
  await page.evaluate(() => (window.__dwFixture!.world.ctxRetryAcknowledges = true));
  await page.evaluate(() => window.__dwFixture!.relaunch());
  await page.locator('[data-testid="compact-topbar"]').waitFor();
  await fromMore(page, "explore-spend");
  await page.getByTestId("explore-my-cards").tap();
  const row = page.getByTestId("gift-order-ctx-order-1");
  await expect(row).not.toContainText("Awaiting payment");
  await expect(async () => {
    await page.clock.runFor(500);
    await expect(row).toContainText("Processing", { timeout: 200 });
  }).toPass();
  expect(await page.evaluate(() => window.__dwFixture!.world.ctxGiftCards!.orders[0].status)).toBe("paid");
});

// A star on a Stores row and on the merchant's purchase is one favorite: it leads the list, stays
// after a relaunch of the screen, and the row keeps its size whichever way the star is.
test("a favorite store leads Stores on a phone, starred from its row or its purchase", async ({ page }) => {
  await openPhone(page, "funded", "light", "&network=mainnet");
  await fromMore(page, "settings-advanced");
  await page.getByRole("switch", { name: "CTX", exact: true }).check({ timeout: 3000 });
  await page.getByRole("button", { name: "Back" }).tap();
  await fromMore(page, "explore-spend");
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

// A wallet with only a Shielded balance buys a card as any other (e2e/gift-shielded.spec.ts has the
// cases): on a phone the purchase says no shortfall, the review is the ordinary one and one Send pays.
// While the Dash moves underneath, the review stays as any send in progress (nothing in it moves), and
// its status says the send takes longer. No sheet of a move shows.
test("a Shielded-only wallet buys a CTX card on a phone through the ordinary review, with one Send", async ({ page }) => {
  await openPhone(page, "funded", "light", "&network=mainnet");
  await fromMore(page, "settings-advanced");
  await page.getByRole("switch", { name: "CTX", exact: true }).check({ timeout: 3000 });
  await page.getByRole("button", { name: "Back" }).tap();
  await fromMore(page, "explore-spend");
  await page.evaluate(() => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    w.coins = w.coins.map((c) => ({ ...c, spendable: false }));
    f.world.ctxPaymentRequest = "acknowledged";
    f.world.rates.settings = { enabled: true, currency: "USD", disclosed: true };
    f.world.rates.cached = [{ code: "USD", price: "190", rateAt: Math.floor(Date.now() / 1000), source: "ctx" }];
    f.emit({ kind: "rates" });
    f.emit({ kind: "balances", network: f.world.launch.network.dirName, walletId: w.summary.walletId, balances: null });
  });
  await page.getByTestId("explore-scope-all").tap();
  await openGiftOnPhone(page, "hudson market");
  await page.getByRole("button", { name: "$25" }).tap();
  await expect(page.getByTestId("gift-summary")).toBeVisible();
  await expect(page.getByTestId("gift-insufficient")).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").tap();
  await page.getByTestId("ctx-account-panel").getByLabel("Email", { exact: true }).fill("ctx@example.invalid");
  await page.getByRole("button", { name: "Send login code" }).tap();
  await page.getByLabel("Verification code", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Verify" }).tap();
  await expect(page.getByTestId("ctx-account-panel")).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").tap();
  const checkout = page.getByTestId("ctx-request-checkout");
  await expect(checkout).toContainText("0.12345678");
  await expect(checkout.locator(".form-problem")).toHaveCount(0);
  await checkout.getByRole("button", { name: "Continue to Pay" }).tap();
  await page.getByTestId("pay-confirm").waitFor();
  await expect(page.getByTestId("pay-confirm-request-name")).toHaveText("CTX");
  const pass = page.getByTestId("pay-confirm-passphrase");
  if (await pass.isVisible()) await pass.fill("demo");
  const send = page.getByTestId("pay-confirm-send");
  // Where Send rests once the sheet is up and it is in view: it stays there while the payment waits.
  await send.scrollIntoViewIfNeeded();
  let before = await send.boundingBox();
  await expect(async () => {
    const was = before;
    await page.waitForTimeout(150);
    before = await send.boundingBox();
    expect(before).toEqual(was);
  }).toPass();
  await send.tap();

  await expect(page.getByTestId("pay-confirm").getByRole("status").filter({ hasText: "Sending… This can take a minute." })).toHaveCount(1);
  await expect(send).toHaveText("Sending…");
  expect(await send.boundingBox()).toEqual(before);
  await expect(page.getByTestId("transfer-body")).toHaveCount(0);
  await expect(page.getByTestId("shielded-body")).toHaveCount(0);
  const calls = () => page.evaluate(() => window.__dwFixture!.calls);
  expect((await calls()).filter((c) => c === "unshield_to_core")).toHaveLength(1);
  expect(await calls()).not.toContain("ctx_gift_card_request_broadcast");

  await page.evaluate(() => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    const txid = "5d".repeat(32);
    const unconfirmed = w.rows.find((r) => r.status.kind === "unconfirmed")!;
    w.coins = [...w.coins, { ...w.coins[0], outpoint: { txid, vout: 0 }, amount: 13_000_000, confirmations: 0, blockHeight: null, instantLocked: false, chainLocked: false, isChange: false, spendable: false, reserved: false, userLocked: false }];
    w.rows.unshift({ ...unconfirmed, txid, txType: "platformTransfer", category: "platform", amount: 13_000_000, label: null });
    f.emit({ kind: "balances", network: f.world.launch.network.dirName, walletId: w.summary.walletId, balances: null });
  });
  await expect(page.getByTestId("gift-fulfilling")).toBeVisible({ timeout: 15_000 });
  expect((await calls()).filter((c) => c === "ctx_gift_card_request_broadcast")).toHaveLength(1);
  expect(await page.evaluate(() => window.__dwFixture!.world.ctxGiftCards!.orders[0].status)).toBe("paid");
});
