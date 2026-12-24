import { expect, test, type Page } from "@playwright/test";
import { fixtureUrl, FUNCTIONAL_THEMES, type Theme } from "./helpers";

// A gift card bought by a wallet whose Dash wallet can't pay for it and whose Shielded balance can.
// To the buyer it is the same purchase: the same quote, the same review, one Send. Underneath, what
// is missing moves from Shielded to the wallet's own Dash wallet, and the card is paid from there
// as soon as that Dash is in, so the seller gets an ordinary Dash payment. No sheet of the move
// ever shows. Where the wallet knows a price for DASH and one send from Shielded pays the whole card,
// a CardsRelay order asks for a Shielded payment instead, and that one send pays it.

const giftRow = (page: Page, key: string) => page.locator(`[data-testid="explore-merchant-row"][data-gift-key="${key}"]`);

async function toStores(page: Page) {
  await page.getByTestId("sidebar-explore").click();
  await page.getByTestId("explore-scope-all").click();
}

async function openGift(page: Page, key: string) {
  await giftRow(page, key).click();
  const buy = page.getByTestId("explore-detail-pane").getByTestId("explore-buy-gift-card");
  const pane = page.getByTestId("gift-purchase-pane");
  await expect(pane.or(buy)).toBeVisible();
  if (!(await pane.isVisible())) await buy.click();
  await expect(pane).toBeVisible();
}

/** The Dash wallet holds `duffs` it can spend (none: nothing at all); the Shielded balance stays. */
async function dashWalletHolds(page: Page, duffs: number) {
  await page.evaluate((duffs) => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    w.coins = w.coins.map((c, i) => (i === 0 && duffs > 0 ? { ...c, amount: duffs, spendable: true, reserved: false, userLocked: false } : { ...c, spendable: false }));
    f.emit({ kind: "balances", network: f.world.launch.network.dirName, walletId: w.summary.walletId, balances: null });
  }, duffs);
}

/** What the move brought reaches the Dash wallet as the engine holds it: the wallet's own coin, in no
 * block yet, which a payment spends at once (the fixture's move adds to the pending balance alone). */
async function reaches(page: Page, duffs: number) {
  await page.evaluate((duffs) => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    const txid = "5d".repeat(32);
    const unconfirmed = w.rows.find((r) => r.status.kind === "unconfirmed")!;
    w.coins = [
      ...w.coins,
      { ...w.coins[0], outpoint: { txid, vout: 0 }, amount: duffs, confirmations: 0, blockHeight: null, instantLocked: false, chainLocked: false, isChange: false, spendable: false, reserved: false, userLocked: false },
    ];
    w.rows.unshift({ ...unconfirmed, txid, txType: "platformTransfer", category: "platform", amount: duffs, label: null });
    f.emit({ kind: "balances", network: f.world.launch.network.dirName, walletId: w.summary.walletId, balances: null });
  }, duffs);
}

async function pricesOn(page: Page, price: string) {
  await page.evaluate((price) => {
    const f = window.__dwFixture!;
    f.world.rates.settings = { enabled: true, currency: "USD", disclosed: true };
    f.world.rates.cached = [{ code: "USD", price, rateAt: Math.floor(Date.now() / 1000), source: "ctx" }];
    f.emit({ kind: "rates" });
  }, price);
}

/** The change coins this wallet's payments made. */
const changeMade = (page: Page) =>
  page.evaluate(() => {
    const { coins } = window.__dwFixture!.world.wallets[0];
    const sent = Object.values(window.__dwFixture!.world.send.sent);
    return coins.filter((c) => sent.some((s) => s.change?.txid === c.outpoint.txid && s.change.vout === c.outpoint.vout)).map((c) => c.amount);
  });

const calls = (page: Page) => page.evaluate(() => window.__dwFixture!.calls);
const made = async (page: Page, of: string[]) => (await calls(page)).filter((c) => of.includes(c));

/** Mainnet, signed in to PiggyCards, on Stores. */
async function piggy(page: Page, theme: Theme) {
  await page.goto(fixtureUrl("funded", theme, "&network=mainnet"));
  await expect(page.getByTestId("sidebar-home")).toBeVisible();
  await page.getByTestId("sidebar-settings").click();
  await page.getByRole("checkbox", { name: "PiggyCards", exact: true }).check({ timeout: 3000 });
  await toStores(page);
  await page.getByTestId("explore-my-cards").click();
  await page.getByTestId("gift-accounts-toggle").click();
  await page.getByLabel("First name").fill("Fixture");
  await page.getByLabel("Last name").fill("Buyer");
  await page.getByLabel("US state").click();
  await page.getByTestId("gift-state-CA").click();
  await page.getByLabel("Email", { exact: true }).fill("fixture@example.invalid");
  await page.getByLabel("I accept the PiggyCards terms and conditions").check();
  await page.getByRole("button", { name: "Send email code" }).click();
  await page.getByLabel("Email code", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page.getByTestId("piggy-account-panel").getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.getByTestId("gift-accounts-drawer").getByRole("button", { name: "Close", exact: true }).click();
  await page.getByTestId("explore-my-cards-back").click();
  await page.getByTestId("explore-scope-all").click();
  await page.getByLabel("Search merchants").fill("Market");
}

/** Testnet with CardsRelay on and an unpaid $25 order at its checkout, the Dash wallet holding `duffs`. */
async function cardsrelayOrder(page: Page, theme: Theme, duffs: number, price: string | null = null) {
  await page.goto(fixtureUrl("funded", theme, "&network=testnet"));
  await expect(page.getByTestId("sidebar-home")).toBeVisible();
  await page.getByTestId("sidebar-settings").click();
  await page.getByRole("checkbox", { name: "CardsRelay", exact: true }).check({ timeout: 3000 });
  await toStores(page);
  await expect(giftRow(page, "fixture barcode")).toBeVisible();
  await dashWalletHolds(page, duffs);
  if (price !== null) await pricesOn(page, price);
  await openGift(page, "fixture barcode");
  await page.getByTestId("gift-amount-2500").click();
  await expect(page.getByTestId("gift-insufficient")).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").click();
  const panel = page.getByTestId("cardsrelay-account-panel");
  await panel.getByLabel("Email", { exact: true }).fill("buyer@example.invalid");
  await page.getByRole("button", { name: "Send login code" }).click();
  await page.getByLabel("Verification code", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(panel).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").click();
  await expect(page.getByTestId("gift-order-pane")).toBeVisible();
}

/** Send on the review: one authorization, as for any payment. */
async function confirm(page: Page) {
  await expect(page.getByTestId("pay-confirm")).toBeVisible();
  await expect(page.getByTestId("pay-confirm-amount")).toContainText("0.12345678");
  const passphrase = page.getByTestId("pay-confirm-passphrase");
  if (await passphrase.isVisible()) await passphrase.fill("demo");
  await page.getByTestId("pay-confirm-send").click();
}

/** No sheet of a move between balances is up: the purchase shows its own steps only. */
async function noMoveSheet(page: Page) {
  await expect(page.getByTestId("transfer-body")).toHaveCount(0);
  await expect(page.getByTestId("shielded-body")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Unshield" })).toHaveCount(0);
}

const AUTH = ["authorize", "authorize_set"];

for (const theme of FUNCTIONAL_THEMES) {
  test(`a wallet with only a Shielded balance buys a CardsRelay card as any other: one review, one Send (${theme})`, async ({ page }) => {
    await cardsrelayOrder(page, theme, 0);

    // The checkout is the usual one: the quote, and Continue.
    const go = page.getByRole("button", { name: "Continue to Pay" });
    await expect(go).toBeEnabled();
    await expect(page.getByTestId("gift-order-pane").locator(".form-problem")).toHaveCount(0);
    await go.click();

    // The review is the usual one: the invoice's amount, and a fee that holds what the move costs
    // (the fixture's 0.00275192) and the 200,000 duffs moved for the payment's own fee.
    await expect(page.getByTestId("pay-confirm-amount")).toContainText("0.12345678");
    await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.00475192");
    await expect(page.getByTestId("pay-confirm-total")).toContainText("0.1282087");
    await noMoveSheet(page);
    expect(await made(page, ["unshield_to_core", ...AUTH])).toEqual([]);
    await confirm(page);

    // One authorization for both, then the move, with the review saying the send takes a while.
    await expect.poll(() => made(page, ["unshield_to_core", ...AUTH])).toEqual(["authorize_set", "unshield_to_core"]);
    await expect(page.getByTestId("pay-confirm")).toContainText("Sending… This can take a minute.");
    await noMoveSheet(page);
    expect(await calls(page)).not.toContain("cardsrelay_gift_card_broadcast");

    // The Dash is in the Dash wallet: the card is paid at once, with nothing more asked.
    await reaches(page, 12_545_678);
    await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible({ timeout: 15_000 });
    await noMoveSheet(page);
    expect(await made(page, ["cardsrelay_gift_card_purchase", ...AUTH, "unshield_to_core", "cardsrelay_gift_card_broadcast"])).toEqual([
      "cardsrelay_gift_card_purchase",
      "authorize_set",
      "unshield_to_core",
      "cardsrelay_gift_card_broadcast",
    ]);
    // All that was moved went to the seller or the fee: no small coin is left to link a later payment.
    expect(await changeMade(page)).toEqual([]);
  });
}

const shieldedOrder = (page: Page) => page.evaluate(() => window.__dwFixture!.world.pending.shielded!.activity[0]);

for (const theme of FUNCTIONAL_THEMES) {
  test(`a CardsRelay card Shielded can pay whole is paid by one Shielded send (${theme})`, async ({ page }) => {
    // $25 less 0.7% at $200 is about 0.124 DASH; the Shielded balance holds 1.25.
    await cardsrelayOrder(page, theme, 0, "200");
    await expect(page.getByTestId("cardsrelay-refund-address")).toContainText("less the network fee");
    await expect(page.getByTestId("gift-order-pane").locator(".form-problem")).toHaveCount(0);
    await page.getByRole("button", { name: "Continue to Pay" }).click();

    // The usual review: the invoice's amount and address, the send's own fee, no fee target or coins.
    await expect(page.getByTestId("pay-confirm-address")).toContainText("tdash1z");
    await expect(page.getByTestId("pay-confirm-fee-mode")).toHaveCount(0);
    await expect(page.getByTestId("pay-confirm-unmixed")).toHaveCount(0);
    await confirm(page);

    // One authorization, one send: nothing goes through the Dash wallet.
    await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible({ timeout: 15_000 });
    await noMoveSheet(page);
    const paid = ["cardsrelay_gift_card_purchase", ...AUTH, "unshield_to_core", "cardsrelay_gift_card_draft", "cardsrelay_gift_card_broadcast", "cardsrelay_gift_card_pay_shielded"];
    expect(await made(page, paid)).toEqual(["cardsrelay_gift_card_purchase", "authorize", "cardsrelay_gift_card_pay_shielded"]);
    expect(await shieldedOrder(page)).toMatchObject({ kind: "sent", credits: "12345678000", memo: null });
  });
}

test("a Shielded payment not confirmed yet is never offered a second time", async ({ page }) => {
  await cardsrelayOrder(page, "light", 0, "200");
  await page.evaluate(() => void (window.__dwFixture!.world.pending.shielded!.next = "unknown"));
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await confirm(page);
  await expect(page.getByTestId("pay-confirm")).toHaveCount(0);
  await expect.poll(() => made(page, ["cardsrelay_gift_card_pay_shielded"])).toHaveLength(1);
  // Not "sent": Platform has not said so.
  const result = page.getByTestId("pay-result");
  await expect(result).toContainText("may have been sent");
  await expect(result.getByTestId("pay-result-retry")).toHaveCount(0);
  await result.getByTestId("pay-result-close").click();
  await expect(result).toHaveCount(0);
  await expect(page.getByTestId("gift-order-pane")).toContainText("may have been sent");
  await expect(page.getByRole("button", { name: "Continue to Pay" })).toHaveCount(0);
});

test("a small card one Shielded send pays is offered where Shielded could not move the Dash first", async ({ page }) => {
  // About 0.0124 DASH at $2,000. A move brings the payment's 0.002 for its fee too, so Shielded is short of that way alone.
  await page.addInitScript(() => {
    const at = setInterval(() => {
      const s = window.__dwFixture?.world.pending.shielded;
      if (!s) return;
      s.balance = "1600000000";
      clearInterval(at);
    }, 5);
  });
  await cardsrelayOrder(page, "light", 0, "2000");
  await expect(page.getByTestId("cardsrelay-refund-address")).toContainText("less the network fee");
});

test("Refresh asks for a Shielded order's quote again", async ({ page }) => {
  await cardsrelayOrder(page, "light", 0, "200");
  await expect(page.getByRole("button", { name: "Continue to Pay" })).toBeEnabled();
  const quotes = (await made(page, ["shielded_send_quote"])).length;
  await page.getByTestId("gift-order-pane").getByRole("button", { name: "Refresh order" }).click();
  await expect.poll(async () => (await made(page, ["shielded_send_quote"])).length).toBeGreaterThan(quotes);
});

test("a Shielded payment refused before it left says so, and the card can be paid again", async ({ page }) => {
  await cardsrelayOrder(page, "light", 0, "200");
  await page.evaluate(() => void (window.__dwFixture!.world.pending.shielded!.next = "refused"));
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm")).toBeVisible();
  const quotes = (await made(page, ["shielded_send_quote"])).length;
  await confirm(page);
  const result = page.getByTestId("pay-result");
  await expect(result).toContainText("Payment not sent");
  await page.evaluate(() => void (window.__dwFixture!.world.pending.shielded!.next = "done"));
  await result.getByRole("button", { name: "Back to payment" }).click();
  // Quoted again: the refusal may have been the old quote's.
  await expect.poll(async () => (await made(page, ["shielded_send_quote"])).length).toBeGreaterThan(quotes);
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await confirm(page);
  await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible({ timeout: 15_000 });
});

for (const [at, when] of [["details", "before the approval"], ["pay", "after it"]] as const) {
  test(`a Shielded order that asks for another amount than the review showed is not paid (seen ${when}), and the new one is shown`, async ({ page }) => {
    await cardsrelayOrder(page, "light", 0, "200");
    await page.getByRole("button", { name: "Continue to Pay" }).click();
    await expect(page.getByTestId("pay-confirm")).toBeVisible();
    const before = await shieldedOrder(page);
    await page.evaluate((at) => void (window.__dwFixture!.world.cardsrelayRepriceAt = at), at);
    await confirm(page);
    const result = page.getByTestId("pay-result");
    await expect(result).toContainText("Payment not sent");
    expect(await made(page, [...AUTH, "cardsrelay_gift_card_pay_shielded"])).toEqual(at === "details" ? [] : ["authorize", "cardsrelay_gift_card_pay_shielded"]);
    expect(await shieldedOrder(page)).toEqual(before);

    // The order, and the next review, show what it asks for now.
    await result.getByRole("button", { name: "Back to payment" }).click();
    await expect(page.locator(".gift-quote")).toContainText("0.125");
    await page.getByRole("button", { name: "Continue to Pay" }).click();
    await expect(page.getByTestId("pay-confirm-amount")).toContainText("0.125");
    const passphrase = page.getByTestId("pay-confirm-passphrase");
    if (await passphrase.isVisible()) await passphrase.fill("demo");
    await page.getByTestId("pay-confirm-send").click();
    await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible({ timeout: 15_000 });
    expect(await shieldedOrder(page)).toMatchObject({ kind: "sent", credits: "12500000000" });
  });
}

test("a Shielded order whose quote failed while Shielded synced can be paid once it has", async ({ page }) => {
  await cardsrelayOrder(page, "light", 0, "200");
  // As the engine tells it: the Shielded state changed, and nothing about the Dash wallet's coins.
  const setReady = (ready: boolean) =>
    page.evaluate((ready) => {
      const f = window.__dwFixture!;
      f.world.pending.shielded!.ready = ready;
      f.emit({ kind: "platform", network: f.world.launch.network.dirName, walletId: f.world.wallets[0].summary.walletId, change: { domain: "shielded" } });
    }, ready);
  const go = page.getByRole("button", { name: "Continue to Pay" });
  await expect(go).toBeEnabled();
  await setReady(false);
  await expect(go).toBeDisabled();
  await expect(page.getByTestId("gift-order-pane").locator(".form-problem")).toBeVisible();
  await setReady(true);
  await expect(go).toBeEnabled({ timeout: 15_000 });
});

test("a Shielded payment that may have left without a record says so, with no Try again", async ({ page }) => {
  await cardsrelayOrder(page, "light", 0, "200");
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm")).toBeVisible();
  await page.evaluate(() => (window.__dwFixture!.world.pending.shielded!.recordLost = true));
  await confirm(page);
  const result = page.getByTestId("pay-result");
  await expect(result).toContainText("Check Activity before you pay again.");
  await expect(result).not.toContainText("Payment not sent");
  await expect(result.getByTestId("pay-result-txid")).toHaveCount(0);
  await expect(result.getByTestId("pay-result-retry")).toHaveCount(0);
});

test("a card that takes both balances is still a Core order, funded from Shielded", async ({ page }) => {
  // About 1.24 DASH at $20: more than Shielded's 1.25 pays with the price room and its fee.
  await cardsrelayOrder(page, "light", 20_000_000, "20");
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm-address")).not.toContainText("tdash1z");
  await expect(page.getByTestId("pay-confirm-fee-mode")).toBeVisible();
});

test("a small coin an earlier purchase left is not spent with what the move brings", async ({ page }) => {
  await cardsrelayOrder(page, "light", 1_774);
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.00475192");
  await confirm(page);
  await expect.poll(() => page.evaluate(() => window.__dwFixture!.world.pending.shielded!.activity[0])).toMatchObject({ kind: "withdrawal", credits: "12545678000" });
  await reaches(page, 12_545_678);
  await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible({ timeout: 15_000 });
  expect(await changeMade(page)).toEqual([]);
  expect(await page.evaluate(() => window.__dwFixture!.world.wallets[0].coins.filter((c) => c.amount === 1_774).length)).toBe(1);
});

test("a PiggyCards card is quoted and paid from a Shielded-only wallet, with no shortfall said", async ({ page }) => {
  await piggy(page, "light");
  await dashWalletHolds(page, 0);
  await pricesOn(page, "190");
  await openGift(page, "hudson market");
  await page.getByTestId("gift-amount-2500").click();
  await expect(page.getByTestId("gift-insufficient")).toHaveCount(0);
  await page.getByTestId("gift-quote-submit").click();
  await expect(page.getByTestId("gift-order-pane")).toBeVisible();
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toEqual(["unshield_to_core"]);
  await reaches(page, 12_545_678);
  await expect.poll(async () => (await made(page, ["gift_card_broadcast"])).length, { timeout: 15_000 }).toBe(1);
  expect(await made(page, ["gift_card_create_order", "unshield_to_core", "gift_card_broadcast"])).toEqual(["gift_card_create_order", "unshield_to_core", "gift_card_broadcast"]);
  expect(await changeMade(page)).toEqual([]);
  await noMoveSheet(page);
});

test("a Dash wallet that holds part of the price takes only the rest from Shielded", async ({ page }) => {
  await cardsrelayOrder(page, "light", 5_000_000);
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await confirm(page);
  // 0.12345678 less the 0.05 held, and the 200,000 duffs moved for the payment's fee.
  await expect.poll(() => page.evaluate(() => window.__dwFixture!.world.pending.shielded!.activity[0])).toMatchObject({ kind: "withdrawal", credits: "7545678000" });
  await reaches(page, 7_545_678);
  await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible({ timeout: 15_000 });
  expect(await changeMade(page)).toEqual([]);
});

test("a Dash wallet that can pay alone pays as before, and nothing leaves Shielded", async ({ page }) => {
  await cardsrelayOrder(page, "light", 50_000_000);
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.00022600");
  await confirm(page);
  await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible();
  expect(await made(page, ["unshield_to_core", "shielded_move_quote", ...AUTH])).toEqual(["authorize"]);
});

test("a move Shielded refuses leaves the card unpaid and says so", async ({ page }) => {
  await cardsrelayOrder(page, "light", 0);
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm")).toBeVisible();
  await page.evaluate(() => (window.__dwFixture!.world.pending.shielded!.poolTooSmall = true));
  await confirm(page);
  const result = page.getByTestId("pay-result");
  await expect(result).toBeVisible();
  await expect(result).toContainText("not sent");
  expect(await calls(page)).not.toContain("cardsrelay_gift_card_broadcast");
});

test("a payment whose Dash came too late is not sent, and the next one waits for that Dash: nothing leaves Shielded twice", async ({ page }) => {
  await page.clock.install();
  await cardsrelayOrder(page, "light", 0);
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toEqual(["unshield_to_core"]);

  // Ten minutes on, the Dash is still not in the Dash wallet: the payment gives up and says where the Dash is.
  await page.clock.fastForward(11 * 60_000);
  const result = page.getByTestId("pay-result");
  await expect(result).toContainText("Payment not sent");
  await expect(result).toContainText("The payment could not be sent in time. Nothing was paid. The DASH for this card is in your Dash wallet now, or on its way there. Pay again to buy the card.");
  expect(await calls(page)).not.toContain("cardsrelay_gift_card_broadcast");

  // Paying again is the usual review, now without the move's cost, and one authorization of a payment alone.
  await result.getByRole("button", { name: "Back to payment" }).click();
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.00200000");
  await confirm(page);
  await expect(page.getByTestId("pay-confirm")).toContainText("Sending… This can take a minute.");
  await reaches(page, 12_545_678);
  await page.clock.fastForward(3_000);
  await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible({ timeout: 15_000 });
  expect(await made(page, [...AUTH, "unshield_to_core", "cardsrelay_gift_card_broadcast"])).toEqual(["authorize_set", "unshield_to_core", "authorize", "cardsrelay_gift_card_broadcast"]);
  await noMoveSheet(page);
});

test("a payment whose Dash took longer than its authorization lasts is confirmed again, and pays from the Dash wallet", async ({ page }) => {
  await page.clock.install();
  await cardsrelayOrder(page, "light", 0);
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toEqual(["unshield_to_core"]);

  // The Dash is in after 110 s: the payment's two-minute authorization is taken as used up. The vault of
  // this wallet gives none without its passphrase, and the passphrase of the press was not kept.
  await page.clock.fastForward(110_000);
  await reaches(page, 12_545_678);
  await page.clock.fastForward(3_000);
  const result = page.getByTestId("pay-result");
  await expect(result).toContainText("The DASH for this payment is in your Dash wallet now, and the payment needs to be confirmed again.");
  expect(await calls(page)).not.toContain("cardsrelay_gift_card_broadcast");
  expect(await made(page, AUTH)).toEqual(["authorize_set", "authorize"]);

  // Confirming again is an ordinary payment from the Dash wallet: nothing from Shielded, and the fee all
  // that was moved for it.
  await result.getByRole("button", { name: "Back to payment" }).click();
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.00200000");
  await confirm(page);
  await expect(page.getByText("TEST-6A3A-36D8-F87E")).toBeVisible({ timeout: 15_000 });
  expect(await made(page, ["unshield_to_core", "cardsrelay_gift_card_broadcast"])).toEqual(["unshield_to_core", "cardsrelay_gift_card_broadcast"]);
  expect(await changeMade(page)).toEqual([]);
});

test("a card neither balance can pay says what the Dash wallet lacks, as before", async ({ page }) => {
  await piggy(page, "light");
  await dashWalletHolds(page, 5_000_000);
  // $100 less 3.5% at $30: 3.21666667 DASH, more than the Dash wallet and the 1.25 DASH in Shielded hold.
  await pricesOn(page, "30");
  await openGift(page, "hudson market");
  await page.getByTestId("gift-amount-10000").click();
  await expect(page.getByTestId("gift-insufficient")).toContainText("Add about 3.16666667 DASH");
  await expect(page.getByTestId("gift-quote-submit")).toBeDisabled();
});
