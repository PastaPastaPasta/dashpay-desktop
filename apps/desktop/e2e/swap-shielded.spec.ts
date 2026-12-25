import { expect, test, type Page } from "@playwright/test";
import { FIXTURE_PASSPHRASE } from "../src/fixture/scenarios";
import { fixtureUrl, FUNCTIONAL_THEMES, type Theme } from "./helpers";

// A swap's deposit and a merchant's payment request paid by a wallet whose Dash wallet falls short and
// whose Shielded balance covers it, as a gift card is (gift-shielded.spec.ts): the usual review and one
// Send. Underneath, what is missing moves to the wallet's own Dash wallet first, so the provider or the
// merchant gets an ordinary Dash payment.

const BTC = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const AUTH = ["authorize", "authorize_set"];
/** The fixture's Shielded balance: 1.25 DASH. */
const SHIELDED = 125_000_000;

/** The Dash wallet holds `duffs` it can spend (none: nothing at all); the Shielded balance stays. */
async function dashWalletHolds(page: Page, duffs: number) {
  await page.evaluate((duffs) => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    w.coins = w.coins.map((c, i) => (i === 0 && duffs > 0 ? { ...c, amount: duffs, spendable: true, reserved: false, userLocked: false } : { ...c, spendable: false }));
    f.emit({ kind: "balances", network: f.world.launch.network.dirName, walletId: w.summary.walletId, balances: null });
  }, duffs);
}

/** What the move brought reaches the Dash wallet, at the address it paid: the wallet's own coin, in no block yet. */
async function reaches(page: Page, duffs: number) {
  await page.evaluate((duffs) => {
    const f = window.__dwFixture!;
    const w = f.world.wallets[0];
    const address = f.world.pending.shielded!.activity[0].counterparty!;
    const txid = "5d".repeat(32);
    const unconfirmed = w.rows.find((r) => r.status.kind === "unconfirmed")!;
    w.coins = [
      ...w.coins,
      { ...w.coins[0], outpoint: { txid, vout: 0 }, address, amount: duffs, confirmations: 0, blockHeight: null, instantLocked: false, chainLocked: false, isChange: false, spendable: true, reserved: false, userLocked: false },
    ];
    w.rows.unshift({ ...unconfirmed, txid, txType: "platformTransfer", category: "platform", amount: duffs, label: null });
    f.emit({ kind: "balances", network: f.world.launch.network.dirName, walletId: w.summary.walletId, balances: null });
  }, duffs);
}

const made = (page: Page, of: string[]) => page.evaluate((of) => window.__dwFixture!.calls.filter((c) => of.includes(c)), of);

/** The change coins this wallet's payments made. */
const changeMade = (page: Page) =>
  page.evaluate(() => {
    const { coins } = window.__dwFixture!.world.wallets[0];
    const sent = Object.values(window.__dwFixture!.world.send.sent);
    return coins.filter((c) => sent.some((s) => s.change?.txid === c.outpoint.txid && s.change.vout === c.outpoint.vout)).map((c) => c.amount);
  });

const withdrawn = (page: Page) => page.evaluate(() => window.__dwFixture!.world.pending.shielded!.activity[0]);

async function confirm(page: Page) {
  await expect(page.getByTestId("pay-confirm")).toBeVisible();
  const passphrase = page.getByTestId("pay-confirm-passphrase");
  if (await passphrase.isVisible()) await passphrase.fill("demo");
  await page.getByTestId("pay-confirm-send").click();
}

/** Mainnet, on Swap's amount step, the Dash wallet holding `duffs`. */
async function sell(page: Page, theme: Theme, duffs: number) {
  await page.goto(fixtureUrl("funded", theme, "&network=mainnet"));
  await expect(page.getByTestId("sidebar-home")).toBeVisible();
  await dashWalletHolds(page, duffs);
  await page.getByTestId("sidebar-swap").click();
  await page.getByTestId("dex-start-sell").click();
}

/** This wallet's scan of the chain is `behind` blocks short of the tip, or done (0). */
const scanBehind = (page: Page, behind: number) =>
  page.evaluate((behind) => {
    const { world, emit } = window.__dwFixture!;
    world.wallets[0].scanHeight = world.sync.tipHeight! - behind;
    emit({ kind: "sync", network: world.launch.network.dirName, status: world.sync });
  }, behind);

const SYNCING = "The wallet is still syncing. Try again once it has finished.";

const pick = (page: Page, source: "auto" | "shielded" | "core") => page.getByTestId(`pay-from-${source}`).click();

/** What the Dash wallet can still spend, coin by coin. */
const left = (page: Page) => page.evaluate(() => window.__dwFixture!.world.wallets[0].coins.filter((c) => c.spendable && !c.reserved).map((c) => c.amount));

async function toReview(page: Page) {
  await page.getByTestId("dex-sell-next-dest").click();
  await page.getByTestId("dex-sell-address").fill(BTC);
  await page.getByTestId("dex-sell-next-review").click();
  await expect(page.getByTestId("dex-sell-confirm")).toBeEnabled();
}

for (const theme of FUNCTIONAL_THEMES) {
  test(`a wallet with only a Shielded balance swaps as any other: one review, one Send (${theme})`, async ({ page }) => {
    await sell(page, theme, 0);
    await expect(page.getByTestId("dex-sell-external-available")).toContainText("1.24");
    await page.getByTestId("dex-sell-amount").fill("0.5");
    await expect(page.getByTestId("dex-sell-step1").locator(".form-problem")).toHaveCount(0);
    await toReview(page);
    await page.getByTestId("dex-sell-confirm").click();

    // The fee holds what the move costs and the 200,000 duffs moved for the deposit's own.
    await expect(page.getByTestId("pay-confirm-amount")).toContainText("0.5");
    await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.0047");
    expect(await made(page, ["unshield_to_core", ...AUTH])).toEqual([]);
    await confirm(page);
    await expect.poll(() => made(page, ["unshield_to_core", ...AUTH])).toEqual(["authorize_set", "unshield_to_core"]);
    await expect(page.getByTestId("pay-confirm")).toContainText("Sending… This can take a minute.");
    expect(await withdrawn(page)).toMatchObject({ kind: "withdrawal", credits: "50200000000" });
    expect(await made(page, ["dex_sell_broadcast"])).toEqual([]);

    await reaches(page, 50_200_000);
    await expect.poll(() => made(page, [...AUTH, "unshield_to_core", "dex_sell_broadcast"]), { timeout: 15_000 }).toEqual(["authorize_set", "unshield_to_core", "dex_sell_broadcast"]);
    await expect(page.getByTestId("pay-confirm")).toHaveCount(0);
    expect(await changeMade(page)).toEqual([]);
  });
}

test("left to the wallet, Shielded pays before a Dash wallet that could, with none of its coins", async ({ page }) => {
  await sell(page, "light", 60_000_000);
  await page.getByTestId("dex-sell-amount").fill("0.5");
  await expect(page.getByTestId("pay-from-auto").locator("input")).toBeChecked();
  await expect(page.getByTestId("pay-from-auto-detail")).toHaveText("Comes from your Shielded balance.");
  await toReview(page);
  await expect(page.getByTestId("dex-sell-from")).toContainText("Shielded balance");
  await page.getByTestId("dex-sell-confirm").click();
  await expect(page.getByTestId("pay-confirm-using")).toContainText("Shielded balance");
  await confirm(page);
  await expect.poll(() => withdrawn(page)).toMatchObject({ kind: "withdrawal", credits: "50200000000" });
  await reaches(page, 50_200_000);
  await expect.poll(() => made(page, ["dex_sell_broadcast"]), { timeout: 15_000 }).toHaveLength(1);
  // What it brought went, and the Dash wallet's own coin is still there.
  expect(await left(page)).toEqual([60_000_000]);
  expect(await changeMade(page)).toEqual([]);
});

test("the Dash wallet, picked, pays alone and nothing leaves Shielded", async ({ page }) => {
  await sell(page, "light", 60_000_000);
  await page.getByTestId("dex-sell-amount").fill("0.5");
  await pick(page, "core");
  await expect(page.getByTestId("dex-sell-external-available")).toContainText("0.60 DASH");
  await toReview(page);
  await page.getByTestId("dex-sell-confirm").click();
  await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.000226");
  await expect(page.getByTestId("pay-confirm-using")).toContainText("Dash wallet");
  await confirm(page);
  await expect.poll(() => made(page, ["dex_sell_broadcast"]), { timeout: 15_000 }).toHaveLength(1);
  expect(await made(page, ["unshield_to_core", ...AUTH])).toEqual(["authorize"]);
});

test("a balance picked refuses more than it holds, whatever the other one has", async ({ page }) => {
  await sell(page, "light", 60_000_000);
  await page.getByTestId("dex-sell-amount").fill("1.1");
  await expect(page.getByTestId("dex-sell-next-dest")).toBeEnabled();
  await pick(page, "core");
  await expect(page.getByTestId("dex-sell-next-dest")).toBeDisabled();
  await pick(page, "shielded");
  await expect(page.getByTestId("dex-sell-next-dest")).toBeEnabled();
  await page.getByTestId("dex-sell-amount").fill("1.4");
  await expect(page.getByTestId("dex-sell-next-dest")).toBeDisabled();
  await pick(page, "auto");
  await expect(page.getByTestId("dex-sell-next-dest")).toBeEnabled();
  await expect(page.getByTestId("pay-from-auto-detail")).toHaveText("Comes from your Shielded balance and Dash wallet.");
});

test("a swap neither balance pays alone takes both, only the rest from Shielded", async ({ page }) => {
  await sell(page, "light", 60_000_000);
  await page.getByTestId("dex-sell-amount").fill("1.5");
  await toReview(page);
  await page.getByTestId("dex-sell-confirm").click();
  await expect(page.getByTestId("pay-confirm-using")).toContainText("Dash wallet and Shielded balance");
  await confirm(page);
  await expect.poll(() => withdrawn(page)).toMatchObject({ kind: "withdrawal", credits: "90200000000" });
  await reaches(page, 90_200_000);
  await expect.poll(() => made(page, ["dex_sell_broadcast"]), { timeout: 15_000 }).toHaveLength(1);
  expect(await changeMade(page)).toEqual([]);
});

for (const source of ["shielded", "core"] as const) {
  test(`Max is the picked balance's, and pays (${source})`, async ({ page }) => {
    await sell(page, "light", 20_000_000);
    await pick(page, source);
    await page.getByTestId("dex-sell-max").click();
    await expect(page.getByTestId("dex-sell-amount")).not.toHaveValue("");
    const typed = Math.round(Number(await page.getByTestId("dex-sell-amount").inputValue()) * 1e8);
    if (source === "core") expect(typed).toBe(20_000_000 - 19_200);
    else expect(typed).toBeGreaterThan(SHIELDED - 1_000_000);
    expect(typed).toBeLessThan(source === "core" ? 20_000_000 : SHIELDED);
    await toReview(page);
    await page.getByTestId("dex-sell-confirm").click();
    await confirm(page);
    if (source === "shielded") {
      await expect.poll(() => made(page, ["unshield_to_core"])).toHaveLength(1);
      await reaches(page, typed + 200_000);
    }
    await expect.poll(() => made(page, ["dex_sell_broadcast"]), { timeout: 15_000 }).toHaveLength(1);
    expect(await left(page)).toEqual(source === "core" ? [] : [20_000_000]);
  });
}

test("Max swaps the Dash wallet and Shielded together, and pays", async ({ page }) => {
  await sell(page, "light", 20_000_000);
  await page.getByTestId("dex-sell-max").click();
  await expect(page.getByTestId("dex-sell-amount")).not.toHaveValue("");
  const typed = Math.round(Number(await page.getByTestId("dex-sell-amount").inputValue()) * 1e8);
  expect(typed).toBeGreaterThan(20_000_000 + SHIELDED - 1_000_000);
  expect(typed).toBeLessThan(20_000_000 + SHIELDED);
  await toReview(page);
  await page.getByTestId("dex-sell-confirm").click();
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toHaveLength(1);
  await reaches(page, typed - 20_000_000 + 200_000);
  await expect.poll(() => made(page, ["dex_sell_broadcast"]), { timeout: 15_000 }).toHaveLength(1);
});

test("Max pays from Shielded past a coin too small to send", async ({ page }) => {
  await sell(page, "light", 500);
  await page.getByTestId("dex-sell-max").click();
  await expect(page.getByTestId("dex-sell-amount")).toHaveValue(/^1\.24/);
  await toReview(page);
});

test("a payment request opened before Shielded was read can be paid once it is", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("hero").waitFor();
  await dashWalletHolds(page, 0);
  const shieldedHolds = (credits: string) =>
    page.evaluate((credits) => {
      const f = window.__dwFixture!;
      f.world.pending.shielded!.balance = credits;
      f.emit({ kind: "platform", network: f.world.launch.network.dirName, walletId: f.world.wallets[0].summary.walletId, change: { domain: "shielded" } } as never);
    }, credits);
  await shieldedHolds("0");
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill("dash:?r=https://shop.example/pr/1042");
  await page.getByTestId("open-uri-open").click();
  await expect(page.getByTestId("pay-request").locator(".form-problem")).toBeVisible();
  await expect(page.getByTestId("pay-request-review")).toBeDisabled();
  await shieldedHolds("125000000000");
  await expect(page.getByTestId("pay-request-review")).toBeEnabled();
  await expect(page.getByTestId("pay-request").locator(".form-problem")).toHaveCount(0);
});

test("a payment request neither balance can pay is refused once, not estimated over and over", async ({ page }) => {
  // An engine that takes a moment, so that the page draws while an estimate runs.
  await page.goto(fixtureUrl("funded", "light", "&delay=20"));
  await page.getByTestId("hero").waitFor();
  await dashWalletHolds(page, 0);
  await page.evaluate(() => {
    const f = window.__dwFixture!;
    f.world.pending.shielded!.balance = "0";
    f.emit({ kind: "platform", network: f.world.launch.network.dirName, walletId: f.world.wallets[0].summary.walletId, change: { domain: "shielded" } } as never);
  });
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill("dash:?r=https://shop.example/pr/1042");
  await page.getByTestId("open-uri-open").click();
  await expect(page.getByTestId("pay-request").locator(".form-problem")).toBeVisible();
  await page.waitForTimeout(1_000);
  const settled = (await made(page, ["draft_estimate"])).length;
  expect(settled).toBeLessThanOrEqual(4);
  await page.waitForTimeout(1_500);
  expect(await made(page, ["draft_estimate"])).toHaveLength(settled);
  await expect(page.getByTestId("pay-request").locator(".form-problem")).toBeVisible();
});

test("a swap takes from Shielded only once a restored wallet's first scan is done", async ({ page }) => {
  await sell(page, "light", 20_000_000);
  await scanBehind(page, 2_000);
  await page.getByTestId("dex-sell-amount").fill("0.5");
  await expect(page.getByTestId("dex-sell-step1").locator(".field-error")).toHaveText(SYNCING);
  await expect(page.getByTestId("dex-sell-next-dest")).toBeDisabled();
  await expect(page.getByTestId("pay-from-shielded")).toHaveAttribute("data-blocked");
  await expect(page.getByTestId("pay-from-shielded-reason")).toHaveText(SYNCING);
  // Picked, its tile alone says so.
  await pick(page, "shielded");
  await expect(page.getByTestId("dex-sell-step1").getByText(SYNCING)).toHaveCount(1);
  await expect(page.getByTestId("dex-sell-next-dest")).toBeDisabled();
  await expect(page.getByTestId("dex-sell-external-available")).toHaveCount(0);
  await pick(page, "auto");
  // The Dash wallet still pays what it holds.
  await page.getByTestId("dex-sell-amount").fill("0.1");
  await expect(page.getByTestId("dex-sell-next-dest")).toBeEnabled();
  await expect(page.getByTestId("pay-from-auto-detail")).toHaveText("Comes from your Dash wallet.");
  await page.getByTestId("dex-sell-amount").fill("0.5");
  await expect(page.getByTestId("dex-sell-next-dest")).toBeDisabled();
  await scanBehind(page, 0);
  await expect(page.getByTestId("dex-sell-next-dest")).toBeEnabled();
  await expect(page.getByTestId("dex-sell-step1").locator(".field-error")).toHaveCount(0);
  await expect(page.getByTestId("pay-from-shielded")).not.toHaveAttribute("data-blocked");
  await toReview(page);
});

test("Send says the same of an outside address while a restored wallet's first scan runs", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light", "&network=mainnet"));
  await expect(page.getByTestId("sidebar-home")).toBeVisible();
  await dashWalletHolds(page, 20_000_000);
  await scanBehind(page, 2_000);
  await page.getByTestId("sidebar-pay").click();
  await page.getByTestId("pay-address").fill(BTC);
  await page.getByTestId("pay-amount").fill("0.5");
  const next = page.getByTestId("pay-continue-dex");
  await expect(next).toBeDisabled();
  await expect(page.getByText(SYNCING).first()).toBeVisible();
  await pick(page, "shielded");
  await expect(page.getByTestId("pay-from-shielded-reason")).toHaveText(SYNCING);
  await expect(page.getByText("Amount exceeds your spendable balance.")).toHaveCount(0);
  await expect(next).toBeDisabled();
  await scanBehind(page, 0);
  await expect(next).toBeEnabled();
  await expect(page.getByText(SYNCING)).toHaveCount(0);
});

test("a payment request waits for a restored wallet's first scan, then is paid from Shielded", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("hero").waitFor();
  await dashWalletHolds(page, 0);
  await scanBehind(page, 2_000);
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill("dash:?r=https://shop.example/pr/1042");
  await page.getByTestId("open-uri-open").click();
  await expect(page.getByTestId("pay-request").locator(".form-problem")).toHaveText(SYNCING);
  await expect(page.getByTestId("pay-request-review")).toBeDisabled();
  await scanBehind(page, 0);
  await expect(page.getByTestId("pay-request-review")).toBeEnabled();
  await expect(page.getByTestId("pay-request").locator(".form-problem")).toHaveCount(0);
});

for (const source of ["shielded", "auto"] as const) {
  test(`the form takes what Max fills and refuses more, before Review (${source})`, async ({ page }) => {
    await sell(page, "light", 20_000_000);
    await pick(page, source);
    await page.getByTestId("dex-sell-max").click();
    await expect(page.getByTestId("dex-sell-amount")).not.toHaveValue("");
    const max = Math.round(Number(await page.getByTestId("dex-sell-amount").inputValue()) * 1e8);
    await page.getByTestId("dex-sell-amount").fill(((max + 50_000) / 1e8).toFixed(8));
    // What is still confirming in the Dash wallet can help a payment it takes part in, never one from Shielded alone.
    await expect(page.getByTestId("dex-sell-step1").locator(".field-error")).toHaveText(source === "shielded" ? "More than your available balance." : "0.20 DASH is still confirming. Try again in a few minutes.");
    await expect(page.getByTestId("dex-sell-next-dest")).toBeDisabled();
    await page.getByTestId("dex-sell-amount").fill((max / 1e8).toFixed(8));
    await expect(page.getByTestId("dex-sell-next-dest")).toBeEnabled();
    await toReview(page);
  });
}

test("an amount neither balance covers is refused where it is typed", async ({ page }) => {
  await sell(page, "light", 20_000_000);
  await page.getByTestId("dex-sell-amount").fill("3");
  await expect(page.getByTestId("dex-sell-step1")).toContainText("More than your available balance.");
  await expect(page.getByTestId("dex-sell-next-dest")).toBeDisabled();
});

test("Send hands an outside address over to Swap with an amount only Shielded covers", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light", "&network=mainnet"));
  await expect(page.getByTestId("sidebar-home")).toBeVisible();
  await dashWalletHolds(page, 0);
  await page.getByTestId("sidebar-pay").click();
  await page.getByTestId("pay-address").fill(BTC);
  // From offers each balance with what it holds, and the wallet's own choice says which it takes.
  await expect(page.getByTestId("pay-external-available")).toContainText("1.24 DASH");
  await expect(page.getByTestId("pay-from-auto-balance")).toHaveText("1.24 DASH");
  await expect(page.getByTestId("pay-from-shielded-balance")).toHaveText("1.24 DASH");
  await expect(page.getByTestId("pay-from-core-balance")).toHaveText("0.00 DASH");
  await page.getByTestId("pay-amount").fill("0.5");
  await expect(page.getByTestId("pay-from-auto-detail")).toHaveText("Comes from your Shielded balance.");
  await pick(page, "core");
  await expect(page.getByTestId("pay-continue-dex")).toBeDisabled();
  await pick(page, "shielded");
  await page.getByTestId("pay-continue-dex").click();
  await expect(page.getByTestId("dex-sell-flow")).toBeVisible();
  await expect(page.getByTestId("dex-sell-confirm")).toBeEnabled();
  // The pick goes along.
  await expect(page.getByTestId("dex-sell-from")).toContainText("Shielded balance");
  await page.getByRole("button", { name: "Amount", exact: true }).click();
  await expect(page.getByTestId("pay-from-shielded").locator("input")).toBeChecked();
});

test("a swap whose Dash came too late says so in a swap's words", async ({ page }) => {
  await page.clock.install();
  await sell(page, "light", 0);
  await page.getByTestId("dex-sell-amount").fill("0.5");
  await page.clock.fastForward(1_000);
  await toReview(page);
  await page.getByTestId("dex-sell-confirm").click();
  await page.clock.fastForward(1_000);
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toEqual(["unshield_to_core"]);
  await page.clock.fastForward(11 * 60_000);
  await expect(page.getByTestId("pay-result")).toContainText("The payment could not be sent in time. Nothing was swapped. What moved from your Shielded balance is in your Dash wallet now, or on its way there. Review the swap again to send it.");
  expect(await made(page, ["dex_sell_broadcast"])).toEqual([]);
});

test("a payment refused after its Dash moved says where the Dash is, and the next one spends it", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("hero").waitFor();
  await dashWalletHolds(page, 0);
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill("dash:?r=https://shop.example/pr/1042");
  await page.getByTestId("open-uri-open").click();
  await page.getByTestId("pay-request-review").click();
  await page.evaluate(() => window.__dwFixture!.fail("draft_prepare", "none"));
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toHaveLength(1);
  await reaches(page, 15_200_000);
  await expect(page.getByTestId("pay-result")).toContainText("Nothing was paid. What moved from your Shielded balance is in your Dash wallet now, or on its way there. Review the payment again to send it.", { timeout: 15_000 });
  await page.evaluate(() => window.__dwFixture!.fail("draft_prepare", null));
  await page.getByTestId("pay-result").getByRole("button", { name: "Back to payment" }).click();
  await page.getByTestId("pay-request-review").click();
  await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.002");
  await confirm(page);
  await expect(page.getByTestId("pay-result-sent")).toBeVisible({ timeout: 15_000 });
  expect(await made(page, ["unshield_to_core"])).toHaveLength(1);
});

/** Send, a Bitcoin address entered, with nothing in the Dash wallet. */
async function sendOutside(page: Page) {
  await page.goto(fixtureUrl("funded", "light", "&network=mainnet"));
  await expect(page.getByTestId("sidebar-home")).toBeVisible();
  await dashWalletHolds(page, 0);
  await page.getByTestId("sidebar-pay").click();
  await page.getByTestId("pay-address").fill(BTC);
  await expect(page.getByTestId("pay-from-auto-balance")).toHaveText("1.24 DASH");
}

test("on Send, a refused Max goes with the balance it was asked of", async ({ page }) => {
  await sendOutside(page);
  await page.getByTestId("pay-amount").fill("0.5");
  await pick(page, "core");
  await page.getByTestId("pay-max").click();
  await expect(page.locator("main")).toContainText("is still confirming");
  await pick(page, "shielded");
  await expect(page.getByTestId("pay-continue-dex")).toBeEnabled();
});

test("on Send, the payment after one handed to Swap starts on any balance again", async ({ page }) => {
  await sendOutside(page);
  await page.getByTestId("pay-amount").fill("0.5");
  await pick(page, "shielded");
  await page.getByTestId("pay-continue-dex").click();
  await expect(page.getByTestId("dex-sell-confirm")).toBeEnabled();
  await page.getByTestId("sidebar-pay").click();
  await page.getByTestId("pay-address").fill(BTC);
  await expect(page.getByTestId("pay-from-auto").locator("input")).toBeChecked();
});

test("a merchant's payment request is paid from a wallet with only a Shielded balance", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("hero").waitFor();
  await dashWalletHolds(page, 0);
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill("dash:?r=https://shop.example/pr/1042");
  await page.getByTestId("open-uri-open").click();
  await expect(page.getByTestId("pay-request-total")).toContainText("0.15");
  await page.getByTestId("pay-request-review").click();
  await confirm(page);
  await expect.poll(() => withdrawn(page)).toMatchObject({ kind: "withdrawal", credits: "15200000000" });
  expect(await made(page, ["bip70_broadcast"])).toEqual([]);
  await reaches(page, 15_200_000);
  await expect(page.getByTestId("pay-result-sent")).toBeVisible({ timeout: 15_000 });
  expect(await made(page, [...AUTH, "unshield_to_core", "bip70_broadcast"])).toEqual(["authorize_set", "unshield_to_core", "bip70_broadcast"]);
  expect(await changeMade(page)).toEqual([]);
});

test("a payment request is paid from the balance picked", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("hero").waitFor();
  await dashWalletHolds(page, 60_000_000);
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill("dash:?r=https://shop.example/pr/1042");
  await page.getByTestId("open-uri-open").click();
  await expect(page.getByTestId("pay-from-auto-detail")).toHaveText("Comes from your Shielded balance.");
  await pick(page, "core");
  await page.getByTestId("pay-request-review").click();
  await expect(page.getByTestId("pay-confirm-using")).toContainText("Dash wallet");
  await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.000226");
  await confirm(page);
  await expect(page.getByTestId("pay-result-sent")).toBeVisible({ timeout: 15_000 });
  expect(await made(page, ["unshield_to_core", ...AUTH])).toEqual(["authorize"]);
});

/** The wallet locks by itself, and is unlocked again. */
async function lockAndUnlock(page: Page) {
  await page.evaluate(() => {
    const f = window.__dwFixture!;
    f.world.lock = { ...f.world.lock, encrypted: true, state: "locked" };
    f.emit({ kind: "vaultLockState", network: f.world.launch.network.dirName, state: "locked" });
  });
  await expect(page.getByTestId("lock-field")).toBeVisible();
  await expect(page.getByTestId("pay-result")).toHaveCount(0);
  await page.getByTestId("lock-field").fill(FIXTURE_PASSPHRASE);
  await page.getByTestId("lock-field").press("Enter");
  await expect(page.getByTestId("lock-screen")).toHaveCount(0);
}

const SWAP_UNSENT = "Nothing was swapped. What moved from your Shielded balance is in your Dash wallet now, or on its way there. Review the swap again to send it.";
const REQUEST_UNSENT = "Nothing was paid. What moved from your Shielded balance is in your Dash wallet now, or on its way there. Review the payment again to send it.";

for (const theme of FUNCTIONAL_THEMES) {
  test(`a swap a lock cut short says so after the unlock, and the next one spends the Dash that moved (${theme})`, async ({ page }) => {
    await sell(page, theme, 0);
    await page.getByTestId("dex-sell-amount").fill("0.5");
    await toReview(page);
    await page.getByTestId("dex-sell-confirm").click();
    await confirm(page);
    await expect.poll(() => made(page, ["unshield_to_core"])).toHaveLength(1);
    await expect(page.getByTestId("pay-confirm")).toContainText("Sending…");
    await lockAndUnlock(page);
    const result = page.getByTestId("pay-result");
    await expect(result).toContainText("Payment not sent");
    await expect(page.getByTestId("pay-result-text")).toHaveText(SWAP_UNSENT);
    await expect(page.getByTestId("pay-result-back")).toHaveText("Close");
    await page.getByTestId("pay-result-back").click();
    await expect(result).toHaveCount(0);
    await reaches(page, 50_200_000);

    await page.getByTestId("sidebar-swap").click();
    await page.getByTestId("dex-start-sell").click();
    await page.getByTestId("dex-sell-amount").fill("0.5");
    await toReview(page);
    await page.getByTestId("dex-sell-confirm").click();
    // The deposit's own fee, and no move's.
    await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.002");
    await confirm(page);
    await expect.poll(() => made(page, ["dex_sell_broadcast"]), { timeout: 15_000 }).toHaveLength(1);
    expect(await made(page, ["unshield_to_core"])).toHaveLength(1);
    await expect(result).toHaveCount(0);
  });
}

test("a payment request a lock cut short says so after the unlock, once", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("hero").waitFor();
  await dashWalletHolds(page, 0);
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill("dash:?r=https://shop.example/pr/1042");
  await page.getByTestId("open-uri-open").click();
  await page.getByTestId("pay-request-review").click();
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toHaveLength(1);
  await lockAndUnlock(page);
  await expect(page.getByTestId("pay-result-text")).toHaveText(REQUEST_UNSENT);
  // Locked again with it unread: said again, not lost.
  await lockAndUnlock(page);
  await expect(page.getByTestId("pay-result-text")).toHaveText(REQUEST_UNSENT);
  await page.getByTestId("pay-result-back").click();
  await expect(page.getByTestId("pay-result")).toHaveCount(0);
  await reaches(page, 15_200_000);
  await page.getByTestId("pay-request-review").click();
  await expect(page.getByTestId("pay-confirm-fee")).toContainText("0.002");
  await confirm(page);
  await expect(page.getByTestId("pay-result-sent")).toBeVisible({ timeout: 15_000 });
  expect(await made(page, ["unshield_to_core"])).toHaveLength(1);
});

test("a swap left while its Dash moves says on another page that it was not sent", async ({ page }) => {
  await page.clock.install();
  await sell(page, "light", 0);
  await page.getByTestId("dex-sell-amount").fill("0.5");
  await page.clock.fastForward(1_000);
  await toReview(page);
  await page.getByTestId("dex-sell-confirm").click();
  await page.clock.fastForward(1_000);
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pay-confirm")).toHaveCount(0);
  await page.getByTestId("sidebar-home").click();
  await expect(page.getByTestId("hero")).toBeVisible();
  await page.clock.fastForward(11 * 60_000);
  await expect(page.getByTestId("pay-result-text")).toHaveText(`The payment could not be sent in time. ${SWAP_UNSENT}`);
  await page.getByTestId("pay-result-back").click();
  await expect(page.getByTestId("pay-result")).toHaveCount(0);
  await expect(page.getByTestId("hero")).toBeVisible();
  expect(await made(page, ["dex_sell_broadcast"])).toEqual([]);
});

test("a swap whose page a link took while its Dash moves says at once that it was not sent", async ({ page }) => {
  await sell(page, "light", 0);
  await page.getByTestId("dex-sell-amount").fill("0.5");
  await toReview(page);
  await page.getByTestId("dex-sell-confirm").click();
  await confirm(page);
  await expect.poll(() => made(page, ["unshield_to_core"])).toHaveLength(1);
  await page.evaluate(() => window.__dwFixture!.deliverLinks([{ kind: "pay", uri: { address: "XNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf", amount: null, label: null, message: null, memo: null }, username: null }]));
  await expect(page.getByTestId("pay-address")).toHaveCount(1);
  await expect(page.getByTestId("pay-result-text")).toHaveText(SWAP_UNSENT);
  await page.getByTestId("pay-result-back").click();
  await expect(page.getByTestId("pay-result")).toHaveCount(0);
  await expect(page.getByTestId("pay-address")).toBeVisible();
});
