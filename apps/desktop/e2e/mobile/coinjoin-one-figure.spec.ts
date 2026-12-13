import { expect, test, type Page } from "@playwright/test";
import { authorize } from "../helpers";
import { openPhone, tab } from "./phone";

// Coins mixing left on the CoinJoin account have one name ("in CoinJoin"), one figure (payments/coinJoinMoney:
// free + held after a round), and one action ("Return to wallet", which frees them over the screen), the same
// wherever they are said: in Send's From card, in Send's From list, beside Transfer's From. A Mixed source with
// nothing to send is not listed. No number under "in CoinJoin" differs from another at the same moment.

const ADDRESS = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";
const inCoinJoin = (text: string) => [...text.matchAll(/([\d.]+) in CoinJoin/g)].map((m) => m[1]);

async function send(page: Page) {
  await page.getByTestId("shortcut-send").tap();
  await page.getByTestId("pay-address").fill(ADDRESS);
  await page.getByTestId("compact-title").tap();
  await expect(page.getByTestId("pay-recipient-chip")).toBeVisible();
}

test("held after a round: Send and Transfer say the same figure in CoinJoin, each with Return to wallet", async ({ page }) => {
  await openPhone(page, "coinjoin-held");
  await page.getByTestId("hero").waitFor();
  await send(page);
  const fold = page.getByTestId("pay-from-fold");
  // Said once, beside its action (a row of From's card), not again under the figure.
  const row = page.getByTestId("pay-from-coinjoin-free");
  await expect(row).toContainText("in CoinJoin");
  await expect(row).toContainText("Return to wallet");
  const sendSays = inCoinJoin(await row.innerText());
  expect(sendSays).toHaveLength(1);
  expect(inCoinJoin(await fold.innerText())).toEqual([]);
  await expect(page.getByText(/not usable here/)).toHaveCount(0);
  // One card: From, the CoinJoin row and Options touch.
  const [a, b, c] = await Promise.all([fold.boundingBox(), row.boundingBox(), page.getByTestId("pay-options-fold").boundingBox()]);
  expect(Math.abs(b!.y - (a!.y + a!.height))).toBeLessThanOrEqual(1);
  expect(Math.abs(c!.y - (b!.y + b!.height))).toBeLessThanOrEqual(1);
  // The From list: the action at its foot.
  await fold.tap();
  await expect(page.getByTestId("pay-from-core")).toBeVisible();
  await expect(page.getByTestId("pay-from-sheet-coinjoin-free")).toBeVisible();
  await page.getByTestId("pay-from-fold-sheet").getByRole("button", { name: "Close" }).first().tap();
  await page.getByTestId("compact-back").tap();
  await page.getByTestId("shortcut-transfer").tap();
  const free = page.getByTestId("transfer-coinjoin-free");
  await expect(free).toContainText("in CoinJoin");
  expect(inCoinJoin(await free.innerText())).toEqual(sendSays);
  // Return to wallet frees them in place, over Transfer, which stays as it was under it.
  await free.tap();
  await expect(page.getByTestId("return-to-core-sheet")).toBeVisible();
  await expect(page.getByTestId("transfer-sheet")).toHaveCount(1);
});

test("Return to wallet on Send keeps what was typed: the coins are freed over the form", async ({ page }) => {
  await openPhone(page, "coinjoin-held");
  await page.getByTestId("hero").waitFor();
  await send(page);
  await page.getByTestId("pay-amount").tap();
  for (const k of "0.1") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
  await page.getByTestId("pay-from-coinjoin-free").tap();
  const sheet = page.getByTestId("return-to-core-sheet");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).first().tap();
  await expect(page.getByTestId("pay-recipient-chip")).toBeVisible();
  await expect(page.getByTestId("pay-amount")).toHaveValue(/0[.,]1/);
});

test("paying a contact, Return to wallet runs over Send: its passphrase sends the return, not Send's review", async ({ page }) => {
  await openPhone(page, "coinjoin-held-dashpay", "light", "&unlock=passphrase");
  await tab(page, "contacts");
  await page.getByTestId("contacts-group-contacts").getByTestId("contact-row").first().tap();
  await page.getByTestId("contact-pay").tap();
  await expect(page.getByTestId("page-pay")).toBeVisible();
  await page.getByTestId("pay-amount").tap();
  for (const k of "0.1") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
  await page.getByTestId("pay-from-coinjoin-free").tap();
  await expect(page.getByTestId("return-to-core-sheet")).toHaveCount(1);
  await page.getByTestId("return-to-core-confirm").tap();
  await authorize(page);
  await expect(page.getByTestId("return-to-core-body")).toHaveAttribute("data-outcome", "done");
  await expect(page.getByTestId("pay-confirm")).toHaveCount(0);
  await page.getByTestId("return-to-core-close").tap();
  await expect(page.getByTestId("return-to-core-sheet")).toHaveCount(0);
  await expect(page.getByTestId("pay-amount")).toHaveValue(/0[.,]1/);
  await expect(page.getByTestId("pay-confirm")).toHaveCount(0);
});

test("where Send's figure spends CoinJoin's denominations itself, it names no other figure for them", async ({ page }) => {
  await openPhone(page, "coinjoin-move");
  await page.getByTestId("hero").waitFor();
  await page.getByTestId("shortcut-transfer").tap();
  await expect(page.getByTestId("transfer-coinjoin-free")).toContainText("in CoinJoin");
  const transferSays = inCoinJoin(await page.getByTestId("transfer-coinjoin-free").innerText());
  expect(transferSays).toHaveLength(1);
  await page.getByTestId("transfer-sheet").getByRole("button", { name: "Close" }).first().tap();
  await send(page);
  const sendSays = inCoinJoin(await page.getByTestId("pay-from").innerText());
  // Either the same figure, or none: never a second number under the same name.
  if (sendSays.length) expect(sendSays).toEqual(transferSays);
});

test("a wallet with nothing mixed lists no Mixed source: never \"Mixed 0.00\"", async ({ page }) => {
  await openPhone(page, "funded");
  await page.getByTestId("hero").waitFor();
  await send(page);
  await page.getByTestId("pay-from-fold").tap();
  await expect(page.getByTestId("pay-from-core")).toBeVisible();
  await expect(page.getByTestId("pay-from-mixed")).toHaveCount(0);
  await expect(page.getByTestId("pay-from-sheet-coinjoin-free")).toHaveCount(0);
});
