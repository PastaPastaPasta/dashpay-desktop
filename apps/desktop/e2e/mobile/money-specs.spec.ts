import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";
import { amountRowBoxes, expectAmountInTrack, expectSameAmountFrame } from "./moneyGeometry";

// The money specs (styles/compact-amount.css), on Transfer's amount row, the first to adopt them:
// the digits stay in their track whatever their length (D-01), the size steps once on one box and
// one baseline (B-23), Max shows when it is on (B-12), and the keypad keeps its digits in place in a
// right-to-left language (B-17).

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

async function openTransfer(page: Page, extra = "") {
  await openPhone(page, "funded", "light", extra, os(test.info().project.name));
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("transfer-from").waitFor();
  await page.getByTestId("amount-keypad").waitFor();
  await settle(page);
}

async function key(page: Page, text: string) {
  for (const k of text) await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
}

const row = (page: Page) => page.getByTestId("transfer-sheet").locator(".ph-amount-row").first();

for (const scale of ["1", "1.3"])
  test(`the amount keeps to its track and its frame from empty to the longest amount (text scale ${scale})`, async ({ page }) => {
    await openTransfer(page, `&textScale=${scale}`);
    const empty = await amountRowBoxes(row(page));
    expectAmountInTrack(empty);
    for (const amount of ["0.00000001", "0.12345678", "1234567.12345678"]) {
      await page.getByTestId("transfer-amount").fill("");
      await key(page, amount);
      await settle(page);
      const b = await amountRowBoxes(row(page));
      expectAmountInTrack(b);
      expectSameAmountFrame(empty, b);
      expect(b.size).toBe("s");
    }
    await page.getByTestId("transfer-amount").fill("");
    await key(page, "1");
    await settle(page);
    const one = await amountRowBoxes(row(page));
    expect(one.size).toBe("l");
    expectAmountInTrack(one);
    expectSameAmountFrame(empty, one);
  });

test("Max shows that it is on, and goes off when the amount is edited", async ({ page }) => {
  await openTransfer(page);
  const max = page.getByTestId("transfer-max");
  await expect(max).toHaveAttribute("aria-pressed", "false");
  await max.tap();
  await expect(max).toHaveAttribute("aria-pressed", "true");
  await key(page, "1");
  await expect(max).toHaveAttribute("aria-pressed", "false");
});

test("the keypad keeps 1 2 3 left to right in Arabic", async ({ page }) => {
  await openTransfer(page, "&lang=ar");
  const x = async (k: string) => (await page.getByTestId(`amount-key-${k}`).boundingBox())!.x;
  expect(await x("1")).toBeLessThan(await x("2"));
  expect(await x("2")).toBeLessThan(await x("3"));
  expect(await x("point")).toBeLessThan(await x("0"));
});
