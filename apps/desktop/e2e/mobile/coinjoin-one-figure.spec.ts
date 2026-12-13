import { expect, test, type Page } from "@playwright/test";
import { openPhone } from "./phone";

// Coins mixing left on the CoinJoin account have one name ("in CoinJoin"), one figure (payments/coinJoinMoney:
// free + held after a round), and one action ("Return to wallet", the CoinJoin page), the same wherever they are
// said: under Send's From, in Send's From list, under Transfer's From. A Mixed source with nothing to send is not
// listed. No number under "in CoinJoin" differs from another at the same moment.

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
  await expect(fold).toContainText("in CoinJoin");
  const sendSays = inCoinJoin(await fold.innerText());
  expect(sendSays).toHaveLength(1);
  await expect(page.getByTestId("pay-from-coinjoin-free")).toHaveText(/Return to wallet/);
  await expect(page.getByText(/not usable here/)).toHaveCount(0);
  // The From list: the action at its foot.
  await fold.tap();
  await expect(page.getByTestId("pay-from-core")).toBeVisible();
  await expect(page.getByTestId("pay-from-sheet-coinjoin-free")).toBeVisible();
  await page.getByTestId("pay-from-fold-sheet").getByRole("button", { name: "Close" }).first().tap();
  await page.getByTestId("compact-back").tap();
  await page.getByTestId("shortcut-transfer").tap();
  const from = page.getByTestId("transfer-from");
  await expect(from).toContainText("in CoinJoin");
  expect(inCoinJoin(await from.innerText())).toEqual(sendSays);
  await expect(page.getByTestId("transfer-coinjoin-free")).toBeVisible();
  // Return to wallet opens the CoinJoin page, where the coins are freed.
  await page.getByTestId("transfer-coinjoin-free").tap();
  await expect(page.getByTestId("transfer-sheet")).toHaveCount(0);
  await expect(page.getByTestId("coinjoin-move")).toBeVisible();
});

test("where Send's figure spends CoinJoin's denominations itself, it names no other figure for them", async ({ page }) => {
  await openPhone(page, "coinjoin-move");
  await page.getByTestId("hero").waitFor();
  await page.getByTestId("shortcut-transfer").tap();
  const transferSays = inCoinJoin(await page.getByTestId("transfer-from").innerText());
  await page.getByTestId("transfer-sheet").getByRole("button", { name: "Close" }).first().tap();
  await send(page);
  const sendSays = inCoinJoin(await page.getByTestId("pay-from-fold").innerText());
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
